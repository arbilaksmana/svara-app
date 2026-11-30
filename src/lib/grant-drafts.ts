import type { AccessGrant, Account, Survey } from './types';

/** Status centang izin sementara sebelum "Simpan izin" menulisnya ke server. */
export type GrantPermissions = { read: boolean; export: boolean; text: boolean };

export function serverGrantPermissions(grant: AccessGrant): GrantPermissions {
  return {
    read: grant.can_read_individual,
    export: grant.can_export,
    text: grant.can_read_free_text,
  };
}

export function sameGrantPermissions(a: GrantPermissions, b: GrantPermissions): boolean {
  return a.read === b.read && a.export === b.export && a.text === b.text;
}

/**
 * Sinkronisasi ulang dari server tidak menimpa draft yang benar-benar dirty. Baris bersih mengikuti
 * server; baris dirty dipertahankan selama grant-nya masih ada sehingga refresh bootstrap tidak
 * menghapus pekerjaan pengguna tanpa jejak.
 */
export function mergeGrantDrafts(
  accessGrants: AccessGrant[],
  current: Record<string, GrantPermissions>,
  dirtyIds: ReadonlySet<string>,
): Record<string, GrantPermissions> {
  return Object.fromEntries(
    accessGrants.map((grant) => {
      const server = serverGrantPermissions(grant);
      const draft = current[grant.id];
      return [grant.id, draft && dirtyIds.has(grant.id) ? draft : server];
    }),
  );
}

export function countDirtyGrantDrafts(
  accessGrants: AccessGrant[],
  drafts: Record<string, GrantPermissions>,
): number {
  return accessGrants.filter((grant) => {
    const draft = drafts[grant.id];
    return draft !== undefined && !sameGrantPermissions(draft, serverGrantPermissions(grant));
  }).length;
}

export type NewGrantScopeProblem = 'owner_redundant' | 'org_admin_redundant' | 'duplicate';

/** Validasi client yang mencerminkan enforcement server untuk grant baru. */
export function newGrantScopeProblem(
  account: Pick<Account, 'id' | 'role' | 'organization_id'> | undefined,
  survey: Pick<Survey, 'id' | 'owner_id' | 'organization_id'> | undefined,
  accessGrants: AccessGrant[],
): NewGrantScopeProblem | null {
  if (!account || !survey) return null;
  if (accessGrants.some((grant) => grant.account_id === account.id && grant.survey_id === survey.id)) return 'duplicate';
  if (survey.owner_id === account.id) return 'owner_redundant';
  if (
    account.role === 'org_admin' &&
    account.organization_id !== null &&
    survey.organization_id === account.organization_id
  ) {
    return 'org_admin_redundant';
  }
  return null;
}
