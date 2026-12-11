import { normalizeRespondentEmail, respondentEmailError } from './respondent-email';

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

export type RespondentGender = keyof typeof RESPONDENT_GENDER_LABELS;
export type IdentityDraft = { name: string; email: string; gender: string; age: string };
export type IdentityErrors = Partial<Record<keyof IdentityDraft, string>>;
export type RespondentIdentityPayload = {
  respondent_name: string;
  respondent_email: string;
  respondent_gender?: RespondentGender;
  respondent_age?: number;
};

export const EMPTY_IDENTITY: IdentityDraft = { name: '', email: '', gender: '', age: '' };

function isGender(value: string): value is RespondentGender {
  return Object.hasOwn(RESPONDENT_GENDER_LABELS, value);
}

export function respondentGenderLabel(value: string | null): string | null {
  return value && isGender(value) ? RESPONDENT_GENDER_LABELS[value] : null;
}

export function validateIdentity(draft: IdentityDraft, fields: IdentityFields | undefined): IdentityErrors {
  const errors: IdentityErrors = {};
  const name = draft.name.trim();
  const emailError = respondentEmailError(draft.email);
  if (!name) errors.name = 'Nama responden wajib diisi.';
  else if (name.length > RESPONDENT_NAME_MAX || /\p{Cc}/u.test(name)) {
    errors.name = `Masukkan nama dalam satu baris, maksimal ${RESPONDENT_NAME_MAX} karakter.`;
  }
  if (emailError) errors.email = emailError;
  if (fields?.identity_gender_enabled && draft.gender && !isGender(draft.gender)) errors.gender = 'Pilih jenis kelamin yang tersedia.';
  if (fields?.identity_age_enabled && draft.age) {
    const age = Number(draft.age);
    if (!Number.isInteger(age) || age < RESPONDENT_AGE_MIN || age > RESPONDENT_AGE_MAX) {
      errors.age = `Usia harus berupa bilangan bulat ${RESPONDENT_AGE_MIN}–${RESPONDENT_AGE_MAX} tahun.`;
    }
  }
  return errors;
}

export function identityPayload(draft: IdentityDraft, fields: IdentityFields): RespondentIdentityPayload {
  return {
    respondent_name: draft.name.trim(),
    respondent_email: normalizeRespondentEmail(draft.email) ?? draft.email,
    ...(fields.identity_gender_enabled && isGender(draft.gender) ? { respondent_gender: draft.gender } : {}),
    ...(fields.identity_age_enabled && draft.age ? { respondent_age: Number(draft.age) } : {}),
  };
}
