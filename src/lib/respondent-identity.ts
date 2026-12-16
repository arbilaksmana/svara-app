import { normalizeRespondentEmail, respondentEmailError } from './respondent-email';
import {
  customIdentityKey, IDENTITY_LIMITS, visibleIdentityFields, type CustomIdentityKey,
  type IdentityFields, type IdentityKey, type IdentityValues,
} from '../../server/identity-schema';
export type { IdentityFields } from '../../server/identity-schema';

export const RESPONDENT_NAME_MAX = 120;
export const RESPONDENT_AGE_MIN = 1;
export const RESPONDENT_AGE_MAX = 120;
export const RESPONDENT_GENDER_LABELS = {
  'laki-laki': 'Laki-laki',
  perempuan: 'Perempuan',
  'tidak-menyebutkan': 'Tidak ingin menyebutkan',
} as const;

export type RespondentGender = keyof typeof RESPONDENT_GENDER_LABELS;
export type IdentityDraft = { name: string; email: string; gender: string; age: string } & IdentityValues;
export type IdentityErrors = Partial<Record<IdentityKey, string>>;
export type RespondentIdentityPayload = {
  respondent_name?: string;
  respondent_email?: string;
  respondent_gender?: RespondentGender;
  respondent_age?: number;
  respondent_custom?: IdentityValues;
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
  for (const field of visibleIdentityFields(fields)) {
    const { key, mode } = field;
    const raw = draft[key] ?? '';
    const value = raw.trim();
    if (!value) {
      if (mode === 'required') errors[key] = `${identityFieldLabel(key, field.label)} wajib diisi.`;
    } else if (key === 'name' && (value.length > RESPONDENT_NAME_MAX || /[\p{Cc}\p{Cs}]/u.test(value))) {
      errors.name = `Masukkan nama dalam satu baris, maksimal ${RESPONDENT_NAME_MAX} karakter.`;
    } else if (key === 'email') {
      const error = respondentEmailError(raw);
      if (error) errors.email = error;
    } else if (key === 'gender' && !isGender(raw)) {
      errors.gender = 'Pilih jenis kelamin yang tersedia.';
    } else if (key === 'age' && (!Number.isInteger(Number(raw)) || Number(raw) < RESPONDENT_AGE_MIN || Number(raw) > RESPONDENT_AGE_MAX)) {
      errors.age = `Usia harus berupa bilangan bulat ${RESPONDENT_AGE_MIN} sampai ${RESPONDENT_AGE_MAX} tahun.`;
    } else if ('type' in field && field.type === 'single_choice' && !field.options.includes(value)) {
      errors[key] = `Pilih salah satu opsi untuk ${field.label}.`;
    } else if ('type' in field && (value.length > IDENTITY_LIMITS.value || /[\p{Cc}\p{Cs}]/u.test(raw))) {
      errors[key] = `Isi teks satu baris, maksimal ${IDENTITY_LIMITS.value} karakter.`;
    }
  }
  return errors;
}

export function identityPayload(draft: IdentityDraft, fields: IdentityFields): RespondentIdentityPayload {
  const payload: RespondentIdentityPayload = {};
  for (const { key } of visibleIdentityFields(fields)) {
    const value = draft[key]?.trim();
    if (!value) continue;
    if (key === 'name') payload.respondent_name = value;
    else if (key === 'email') payload.respondent_email = normalizeRespondentEmail(draft.email) ?? draft.email;
    else if (key === 'gender' && isGender(value)) payload.respondent_gender = value;
    else if (key === 'age') payload.respondent_age = Number(value);
    else if (customIdentityKey(key)) (payload.respondent_custom ??= {})[key] = value;
  }
  return payload;
}

export function identityFieldLabel(key: IdentityKey, label: string): string {
  return key === 'name' || key === 'email' ? `${label} responden` : label;
}

export function identityDisplayValue(identity: {
  respondent_name?: string | null;
  respondent_email?: string | null;
  respondent_gender?: string | null;
  respondent_age?: number | null;
  respondent_custom?: IdentityValues;
}, key: IdentityKey) {
  if (key === 'name') return identity.respondent_name;
  if (key === 'email') return identity.respondent_email;
  if (key === 'gender') return respondentGenderLabel(identity.respondent_gender ?? null);
  if (key === 'age') return identity.respondent_age == null ? null : `${identity.respondent_age} tahun`;
  return identity.respondent_custom?.[key as CustomIdentityKey];
}
