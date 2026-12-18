import { fail } from './http.ts';
import { recipientEmailOrNull } from './mailer.ts';
import {
  BUILTIN_IDENTITY_KEYS, customIdentityKey, IDENTITY_LABELS, IDENTITY_LIMITS, IDENTITY_MODES,
  identitySchemaFor, type CustomIdentityField, type IdentityFields, type IdentityMode, type IdentityValues,
} from './identity-schema.ts';

export const RESPONDENT_NAME_MAX = 120;
export const RESPONDENT_AGE_MIN = 1;
export const RESPONDENT_AGE_MAX = 120;
export const RESPONDENT_GENDER_LABELS = {
  'laki-laki': 'Laki-laki',
  perempuan: 'Perempuan',
  'tidak-menyebutkan': 'Tidak ingin menyebutkan',
} as const;

function objectInput(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function singleLine(raw: unknown, max: number): string | undefined {
  if (typeof raw !== 'string' || /[\p{Cc}\p{Cs}]/u.test(raw)) return;
  const text = raw.trim();
  return text && text.length <= max ? text : undefined;
}

function schemaError(message: string): never {
  fail(422, 'validation_error', message, { field: 'identity_schema' });
}

function modeInput(raw: unknown): IdentityMode {
  if (typeof raw !== 'string' || !Object.hasOwn(IDENTITY_MODES, raw)) schemaError('Pilih status yang tersedia untuk setiap kolom identitas.');
  return raw as IdentityMode;
}

export function identitySettingsInput(body: Record<string, unknown>, current: IdentityFields): IdentityFields {
  const baseline = identitySchemaFor(current);
  if (body.identity_schema === undefined) {
    const builtins = { ...baseline.builtins };
    for (const key of ['gender', 'age'] as const) {
      const field = `identity_${key}_enabled`;
      const flag = body[field];
      if (flag === undefined) continue;
      if (typeof flag !== 'boolean') fail(422, 'validation_error', `${field} wajib berupa boolean.`, { field });
      if (!flag) builtins[key] = 'hidden';
      else if (builtins[key] === 'hidden') builtins[key] = 'optional';
    }
    return {
      identity_gender_enabled: builtins.gender !== 'hidden',
      identity_age_enabled: builtins.age !== 'hidden',
      identity_schema: current.identity_schema ? { ...baseline, builtins } : null,
    };
  }
  const schema = objectInput(body.identity_schema);
  const rawBuiltins = objectInput(schema?.builtins);
  if (!schema || !rawBuiltins || !Array.isArray(schema.custom) || schema.custom.length > IDENTITY_LIMITS.fields) {
    schemaError(`Atur kolom bawaan dan paling banyak ${IDENTITY_LIMITS.fields} kolom tambahan.`);
  }
  if (Object.keys(schema).some((key) => key !== 'builtins' && key !== 'custom')
    || Object.keys(rawBuiltins).some((key) => !Object.hasOwn(IDENTITY_LABELS, key))) {
    schemaError('Gunakan hanya pengaturan kolom identitas yang tersedia.');
  }
  const builtins = { ...baseline.builtins };
  for (const key of BUILTIN_IDENTITY_KEYS) builtins[key] = modeInput(rawBuiltins[key]);
  const keys = new Set<string>();
  const labels = new Set<string>(Object.values(IDENTITY_LABELS).map((value) => value.toLowerCase()));
  const custom = schema.custom.map((raw: unknown): CustomIdentityField => {
    const row = objectInput(raw);
    const key = row?.key;
    const label = singleLine(row?.label, IDENTITY_LIMITS.label);
    const type = row?.type;
    if (!row || Object.keys(row).some((key) => !['key', 'label', 'type', 'mode', 'options'].includes(key))
      || !customIdentityKey(key) || keys.has(key) || !label || labels.has(label.toLowerCase())
      || (type !== 'text' && type !== 'single_choice')) {
      schemaError('Isi nama kolom tambahan yang berbeda dan pilih tipe kolom yang tersedia.');
    }
    keys.add(key);
    labels.add(label.toLowerCase());
    const mode = modeInput(row?.mode);
    let options: string[] = [];
    if (type === 'single_choice') {
      if (!Array.isArray(row?.options) || row.options.length < 2 || row.options.length > IDENTITY_LIMITS.options) {
        schemaError(`${label}: isi 2 sampai ${IDENTITY_LIMITS.options} pilihan.`);
      }
      const seen = new Set<string>();
      options = row.options.map((value: unknown) => {
        const option = singleLine(value, IDENTITY_LIMITS.value);
        if (!option || seen.has(option.toLowerCase())) schemaError(`${label}: isi pilihan berbeda, maksimal ${IDENTITY_LIMITS.value} karakter per pilihan.`);
        seen.add(option.toLowerCase());
        return option;
      });
    } else if (row.options !== undefined && (!Array.isArray(row.options) || row.options.length !== 0)) {
      schemaError(`${label}: kolom teks tidak memiliki daftar pilihan.`);
    }
    return { key, label, mode, type, options };
  });
  return {
    identity_gender_enabled: builtins.gender !== 'hidden',
    identity_age_enabled: builtins.age !== 'hidden',
    identity_schema: { builtins, custom },
  };
}

function identityValue(mode: IdentityMode, raw: unknown, field: string, label: string): unknown {
  if (mode === 'hidden') return null;
  if (raw == null || (typeof raw === 'string' && !raw.trim())) {
    if (mode === 'required') fail(422, `${field}_required`, `${label} wajib diisi.`, { field });
    return null;
  }
  return raw;
}

export function respondentIdentityInput(fields: IdentityFields, body: Record<string, unknown>, legacyRetry = false) {
  const { builtins, custom } = identitySchemaFor(fields);
  const emailValue = identityValue(builtins.email, body.respondent_email, 'respondent_email', 'Email responden');
  const email = recipientEmailOrNull(emailValue);
  if (emailValue !== null && !email) {
    fail(422, 'respondent_email_invalid', 'Email responden tidak valid. Gunakan format nama@domain tanpa spasi atau baris baru.', { field: 'respondent_email' });
  }
  const nameValue = identityValue(legacyRetry ? 'hidden' : builtins.name, body.respondent_name, 'respondent_name', 'Nama responden');
  const name = singleLine(typeof nameValue === 'string' ? nameValue.trim() : nameValue, RESPONDENT_NAME_MAX) ?? null;
  if (nameValue !== null && !name) {
    fail(422, 'respondent_name_invalid', `Masukkan nama dalam satu baris, maksimal ${RESPONDENT_NAME_MAX} karakter.`, { field: 'respondent_name' });
  }
  const gender = identityValue(builtins.gender, body.respondent_gender, 'respondent_gender', 'Jenis kelamin');
  if (gender !== null && (typeof gender !== 'string' || !Object.hasOwn(RESPONDENT_GENDER_LABELS, gender))) {
    fail(422, 'respondent_gender_invalid', 'Pilih jenis kelamin yang tersedia.', { field: 'respondent_gender' });
  }
  const age = identityValue(builtins.age, body.respondent_age, 'respondent_age', 'Usia');
  if (age !== null && (typeof age !== 'number' || !Number.isInteger(age) || age < RESPONDENT_AGE_MIN || age > RESPONDENT_AGE_MAX)) {
    fail(422, 'respondent_age_invalid', `Usia harus berupa bilangan bulat ${RESPONDENT_AGE_MIN} sampai ${RESPONDENT_AGE_MAX} tahun.`, { field: 'respondent_age' });
  }
  const incoming = objectInput(body.respondent_custom);
  if (body.respondent_custom != null && !incoming && custom.some(({ mode }) => mode !== 'hidden')) {
    fail(422, 'respondent_custom_invalid', 'Isian identitas tambahan tidak valid.', { field: 'respondent_custom' });
  }
  const values: IdentityValues = {};
  for (const { key, label, mode, type, options } of custom) {
    const value = identityValue(mode, incoming?.[key], 'respondent_custom', label);
    if (value === null) continue;
    const text = singleLine(value, IDENTITY_LIMITS.value);
    if (!text || (type === 'single_choice' && !options.includes(text))) {
      fail(422, 'respondent_custom_invalid', `${label}: ${type === 'single_choice' ? 'pilih salah satu opsi yang tersedia.' : `isi teks satu baris, maksimal ${IDENTITY_LIMITS.value} karakter.`}`, { field: 'respondent_custom', key });
    }
    values[key] = text;
  }
  return {
    respondent_email: email, respondent_name: name, respondent_gender: gender, respondent_age: age,
    ...(Object.keys(values).length ? { respondent_custom: values } : {}),
  };
}
