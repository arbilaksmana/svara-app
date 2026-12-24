import { randomBytes } from 'node:crypto';

/**
 * Kode undangan survei (`UND-…`) dan organisasi (`ORG-…`): 12 simbol = 60 bit, dikelompokkan empat-empat.
 * Alfabetnya tanpa I, L, O, U supaya tidak tertukar dengan 1 dan 0 saat disalin dari layar atau kertas.
 */
export type InvitationCodePrefix = 'UND' | 'ORG';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const LENGTH = 12;
const MAX_ATTEMPTS = 5;
/** Kode undangan survei yang dibuat sebelum bentuk 12 simbol. */
const LEGACY_SURVEY_CODE = /^[0-9A-F]{8}$/;
const CODE_CONSTRAINTS = new Set(['invitations_code_key', 'organization_invitations_code_key']);

const format = (prefix: InvitationCodePrefix, symbols: string) => `${prefix}-${symbols.match(/.{4}/g)!.join('-')}`;

function newInvitationCode(prefix: InvitationCodePrefix): string {
  // 256 habis dibagi 32, jadi setiap simbol sama peluangnya.
  return format(prefix, Array.from(randomBytes(LENGTH), (byte) => ALPHABET[byte % ALPHABET.length]).join(''));
}

/**
 * Bentuk yang dicari untuk satu ketikan, berurutan: persis (huruf besar-kecil diabaikan) untuk kode lama,
 * lalu bentuk baku. Awalan dan pemisah boleh tidak diketik; di kode baru O/I/L dibaca sebagai 0/1/1.
 */
export function invitationCodeCandidates(prefix: InvitationCodePrefix, typed: string): string[] {
  const exact = typed.trim().toUpperCase();
  if (!exact) return [];
  const compact = exact.replace(/[^A-Z0-9]/g, '');
  const body = compact.startsWith(prefix) ? compact.slice(prefix.length) : compact;
  const symbols = body.replaceAll('O', '0').replace(/[IL]/g, '1');
  let canonical = exact;
  if (symbols.length === LENGTH && [...symbols].every((symbol) => ALPHABET.includes(symbol))) canonical = format(prefix, symbols);
  else if (LEGACY_SURVEY_CODE.test(body)) canonical = `${prefix}-${body}`;
  return canonical === exact ? [exact] : [exact, canonical];
}

function isCodeCollision(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  return code === '23505' && typeof constraint === 'string' && CODE_CONSTRAINTS.has(constraint);
}

/** `insert` harus mencakup seluruh transaksinya: kode yang sudah terpakai membatalkannya, lalu diulang dengan kode baru. */
export async function withNewInvitationCode<T>(prefix: InvitationCodePrefix, insert: (code: string) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await insert(newInvitationCode(prefix));
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS || !isCodeCollision(error)) throw error;
    }
  }
}
