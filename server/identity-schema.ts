export const IDENTITY_LABELS = { name: 'Nama', email: 'Email', age: 'Usia', gender: 'Jenis kelamin' } as const;
export const IDENTITY_MODES = { required: 'Wajib', optional: 'Opsional', hidden: 'Tidak ditampilkan' } as const;
export const IDENTITY_LIMITS = { fields: 10, label: 80, options: 20, value: 120 } as const;
export type IdentityMode = keyof typeof IDENTITY_MODES;
export type BuiltinIdentityKey = keyof typeof IDENTITY_LABELS;
export type CustomIdentityKey = `id_${string}`;
export type IdentityKey = BuiltinIdentityKey | CustomIdentityKey;
export type IdentityValues = Partial<Record<CustomIdentityKey, string>>;

export interface CustomIdentityField {
  key: CustomIdentityKey;
  label: string;
  mode: IdentityMode;
  type: 'text' | 'single_choice';
  options: string[];
}

export interface IdentitySchema {
  builtins: Record<BuiltinIdentityKey, IdentityMode>;
  custom: CustomIdentityField[];
}

export interface IdentityFields {
  identity_gender_enabled: boolean;
  identity_age_enabled: boolean;
  identity_schema?: IdentitySchema | null;
}

export const BUILTIN_IDENTITY_KEYS = Object.keys(IDENTITY_LABELS) as BuiltinIdentityKey[];

export function identitySchemaFor(fields?: Partial<IdentityFields>): IdentitySchema {
  return fields?.identity_schema ?? {
    builtins: {
      name: 'required', email: 'required',
      age: fields?.identity_age_enabled ? 'optional' : 'hidden',
      gender: fields?.identity_gender_enabled ? 'optional' : 'hidden',
    },
    custom: [],
  };
}

export function visibleIdentityFields(fields?: Partial<IdentityFields>) {
  const schema = identitySchemaFor(fields);
  return [
    ...BUILTIN_IDENTITY_KEYS.map((key) => ({ key, label: IDENTITY_LABELS[key], mode: schema.builtins[key] })),
    ...schema.custom,
  ].filter(({ mode }) => mode !== 'hidden');
}

export function customIdentityKey(value: unknown): value is CustomIdentityKey {
  return typeof value === 'string' && /^id_[a-z0-9_]{1,40}$/u.test(value);
}

export function legacyNamelessRetry(fields: IdentityFields, name: unknown): boolean {
  const { builtins, custom } = identitySchemaFor(fields);
  return (name === undefined || name === '')
    && builtins.name === 'required' && builtins.email === 'required'
    && builtins.age === 'hidden' && builtins.gender === 'hidden' && custom.length === 0;
}
