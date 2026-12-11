import { nowIso, run } from './db.ts';
import { newId } from './http.ts';

export interface CredentialAccountInput {
  id?: string;
  email: string;
  displayName: string;
  role: 'super_admin' | 'org_admin' | 'creator';
  status?: 'active' | 'suspended';
  organizationId?: string | null;
  passwordHash: string;
  emailVerified?: boolean;
  consentVersion?: string | null;
  consentAcceptedAt?: string | null;
  /** Hanya true untuk akun yang sandinya ditetapkan pihak lain dan wajib dirotasi pemiliknya. */
  passwordChangeRequired?: boolean;
}

/** Menulis pasangan user+credential account sesuai skema Better Auth; dipakai seed/bootstrap/provisioning admin. */
export async function insertCredentialAccount(input: CredentialAccountInput): Promise<string> {
  const id = input.id ?? newId('u');
  const createdAt = nowIso();
  await run(
    `INSERT INTO accounts (id, email, display_name, email_verified, image, created_at, updated_at,
                           role, status, consent_version, consent_accepted_at, organization_id, password_change_required)
     VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    input.email,
    input.displayName,
    input.emailVerified === false ? 0 : 1,
    createdAt,
    createdAt,
    input.role,
    input.status ?? 'active',
    input.consentVersion ?? null,
    input.consentAcceptedAt ?? null,
    input.organizationId ?? null,
    input.passwordChangeRequired === true,
  );
  await run(
    `INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at)
     VALUES (?, ?, 'credential', ?, ?, ?, ?)`,
    newId('acc'),
    id,
    id,
    input.passwordHash,
    createdAt,
    createdAt,
  );
  return id;
}

/** Memperbarui hash kredensial Better Auth; dipakai hanya oleh jalur administratif yang memang mengganti sandi. */
export async function updateCredentialPassword(accountId: string, passwordHash: string): Promise<void> {
  await run(
    `UPDATE account SET password = ?, updated_at = ? WHERE provider_id = 'credential' AND user_id = ?`,
    passwordHash,
    nowIso(),
    accountId,
  );
}
