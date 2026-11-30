import type { AccessGrant, Account, Survey } from './types';

export interface GrantSurveySettings {
  allowResults: boolean;
  allowIndividual: boolean;
}

/**
 * Akses efektif pemegang grant, selaras server/http.ts: grant apa pun membuka metadata;
 * agregat butuh allowResults, individual butuh flag grant + allowIndividual, dan ekspor
 * per-responden tidak lebih longgar dari akses individual; teks bebas adalah isi individual,
 * jadi juga disembunyikan saat akses individual tidak efektif. `can_export` tanpa akses individual
 * masih berarti ekspor kodebook/non-individual, bukan ekspor data responden.
 */
export function effectiveGrantAccess(
  grant: Pick<AccessGrant, 'can_read_individual' | 'can_export' | 'can_read_free_text'>,
  settings: GrantSurveySettings | undefined,
): string {
  const parts = ['Metadata'];
  if (settings?.allowResults) parts.push('Agregat');
  const individual = Boolean(grant.can_read_individual && settings?.allowIndividual);
  if (individual) parts.push('Jawaban individual');
  if (individual && grant.can_read_free_text) parts.push('Teks bebas');
  if (grant.can_export) parts.push(individual ? 'Ekspor data' : 'Ekspor kodebook');
  return parts.join(' · ');
}

/** Cakupan lintas organisasi hanya dapat dibuktikan untuk survei organisasi yang organisasinya berbeda dari organisasi pemegang grant. */
export function isCrossOrgGrant(
  grant: Pick<AccessGrant, 'survey_id'>,
  account: Pick<Account, 'organization_id'> | undefined,
  survey: Pick<Survey, 'organization_id'> | undefined,
): boolean {
  if (!grant.survey_id || !survey?.organization_id || !account) return false;
  return account.organization_id !== survey.organization_id;
}

/** Nilai null/undefined berarti organisasi belum memutuskan transfer lintas batas, bukan penolakan. */
export function crossBorderTransferText(value: boolean | number | null | undefined): string {
  if (value === null || value === undefined) return 'Belum diisi';
  return value ? 'Ya' : 'Tidak';
}
