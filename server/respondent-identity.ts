import { fail } from './http.ts';

export interface IdentityFields {
  identity_gender_enabled: boolean;
  identity_age_enabled: boolean;
}

export const RESPONDENT_NAME_MAX = 120;
export const RESPONDENT_AGE_MIN = 1;
export const RESPONDENT_AGE_MAX = 120;
export const RESPONDENT_GENDER_LABELS = {
  'laki-laki': 'Laki-laki',
  perempuan: 'Perempuan',
  'tidak-menyebutkan': 'Tidak ingin menyebutkan',
} as const;

export function respondentNameInput(raw: unknown): string {
  const field = 'respondent_name';
  if (raw == null || (typeof raw === 'string' && !raw.trim())) {
    fail(422, 'respondent_name_required', 'Nama responden wajib diisi.', { field });
  }
  if (typeof raw !== 'string' || raw.trim().length > RESPONDENT_NAME_MAX || /\p{Cc}/u.test(raw.trim())) {
    fail(422, 'respondent_name_invalid', `Masukkan nama dalam satu baris, maksimal ${RESPONDENT_NAME_MAX} karakter.`, { field });
  }
  return raw.trim();
}

export function optionalRespondentIdentity(fields: IdentityFields, body: Record<string, unknown>) {
  const gender = fields.identity_gender_enabled ? body.respondent_gender ?? null : null;
  const age = fields.identity_age_enabled ? body.respondent_age ?? null : null;
  if (gender !== null && (typeof gender !== 'string' || !Object.hasOwn(RESPONDENT_GENDER_LABELS, gender))) {
    fail(422, 'respondent_gender_invalid', 'Pilih jenis kelamin yang tersedia.', { field: 'respondent_gender' });
  }
  if (age !== null && (typeof age !== 'number' || !Number.isInteger(age) || age < RESPONDENT_AGE_MIN || age > RESPONDENT_AGE_MAX)) {
    fail(422, 'respondent_age_invalid', `Usia harus berupa bilangan bulat ${RESPONDENT_AGE_MIN}–${RESPONDENT_AGE_MAX} tahun.`, { field: 'respondent_age' });
  }
  return { respondent_gender: gender, respondent_age: age };
}
