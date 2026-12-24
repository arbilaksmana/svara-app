import { get, run } from './db.ts';
import { ApiError } from './http.ts';
import { invitationCodeCandidates } from './invitation-codes.ts';

/**
 * Siklus hidup kode undangan organisasi: aktif, terpakai, dicabut, atau kedaluwarsa.
 * Dipakai rute organisasi (daftar/cabut) dan pendaftaran (konsumsi) agar keduanya
 * menilai kelayakan kode dengan aturan yang sama.
 */

export interface OrganizationInvitationRow {
  id: string;
  organization_id: string;
  code: string;
  created_by: string;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  used_at: string | null;
  used_by: string | null;
}

export type OrganizationInvitationStatus = 'active' | 'used' | 'revoked' | 'expired';

export const ORGANIZATION_INVITATION_COLUMNS =
  'id, organization_id, code, created_by, created_at, expires_at, revoked_at, used_at, used_by';

/** Semua kode berumur 14 hari; migrasi 009 mengisi baris lama dan mewajibkan expires_at. */
export const INVITATION_TTL_DAYS = 14;

/** Batas jumlah kode terbaru yang dikembalikan daftar undangan organisasi. */
export const INVITATION_LIST_LIMIT = 50;

export function invitationStatus(
  row: Pick<OrganizationInvitationRow, 'expires_at' | 'revoked_at' | 'used_at'>,
  now: string,
): OrganizationInvitationStatus {
  if (row.used_at) return 'used';
  if (row.revoked_at) return 'revoked';
  if (row.expires_at <= now) return 'expired';
  return 'active';
}

export interface ValidatedOrganizationInvitation {
  invitation: OrganizationInvitationRow;
  /** Konsumsi race-safe; sukses hanya bila baris masih belum terpakai/dicabut/kedaluwarsa. */
  consume: (usedBy: string, consumedAt: string) => Promise<void>;
}

function invalidOrganizationInvitation(): ApiError {
  return new ApiError(422, 'invalid_invite_code', 'Kode undangan organisasi tidak berlaku.');
}

/**
 * Satu pintu validasi + konsumsi undangan organisasi untuk registrasi dan redeem onboarding.
 * Validasi awal memberi baris yang layak; `consume` tetap menilai ulang secara atomik karena
 * kode sekali-pakai dapat direbut dua permintaan paralel di antara kedua langkah itu.
 */
export async function validateOrganizationInvitationForUse(
  code: string,
  now: string,
): Promise<ValidatedOrganizationInvitation> {
  let invitation: OrganizationInvitationRow | undefined;
  for (const candidate of invitationCodeCandidates('ORG', code)) {
    invitation ??= await get<OrganizationInvitationRow>(
      `SELECT ${ORGANIZATION_INVITATION_COLUMNS} FROM organization_invitations WHERE code = ?`,
      candidate,
    );
  }
  if (!invitation || invitationStatus(invitation, now) !== 'active') {
    throw invalidOrganizationInvitation();
  }

  return {
    invitation,
    consume: async (usedBy, consumedAt) => {
      const consumed = await run(
        `UPDATE organization_invitations SET used_at = ?, used_by = ?
           WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?`,
        consumedAt,
        usedBy,
        invitation.id,
        consumedAt,
      );
      if (consumed === 0) throw invalidOrganizationInvitation();
    },
  };
}

/** ISO-8601 UTC; perbandingan string aman karena semua waktu disimpan dengan format yang sama. */
export function invitationExpiry(createdAt: string): string {
  return new Date(Date.parse(createdAt) + INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString();
}
