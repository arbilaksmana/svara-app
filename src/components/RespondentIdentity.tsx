import type { ReactNode } from 'react';
import { Field, TextInput } from './ui';
import { NativeSelect } from './ui/native-select';
import {
  EMPTY_IDENTITY, RESPONDENT_AGE_MAX, RESPONDENT_AGE_MIN, RESPONDENT_GENDER_LABELS, RESPONDENT_NAME_MAX,
  type IdentityDraft, type IdentityErrors, type IdentityFields,
} from '../lib/respondent-identity';

export function RespondentIdentity({
  id = 'respondent', fields, value = EMPTY_IDENTITY, errors, onChange, onBlur, children,
}: {
  id?: string;
  fields: IdentityFields;
  value?: IdentityDraft;
  errors?: IdentityErrors;
  onChange?: (key: keyof IdentityDraft, value: string) => void;
  onBlur?: (key: keyof IdentityDraft) => void;
  children?: ReactNode;
}) {
  const disabled = !onChange;
  return (
    <section aria-labelledby={`${id}-identity-title`} className="rounded-2xl border border-n200 bg-n0 p-5 sm:p-6">
      <h2 id={`${id}-identity-title`} className="text-h3 font-bold text-ink">Identitas responden</h2>
      <p className="mt-1 text-body-sm text-ink-muted">Nama dan email wajib diisi. Identitas disimpan bersama jawaban.</p>
      {children}
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field id={`${id}-name`} label="Nama responden" error={errors?.name} required>
          {(aria) => <TextInput {...aria} autoComplete="name" maxLength={RESPONDENT_NAME_MAX} value={value.name} disabled={disabled} required onChange={(event) => onChange?.('name', event.target.value)} onBlur={() => onBlur?.('name')} />}
        </Field>
        <Field id={`${id}-email`} label="Email responden" error={errors?.email} required>
          {(aria) => <TextInput {...aria} type="email" autoComplete="email" inputMode="email" maxLength={254} placeholder="nama@domain" value={value.email} disabled={disabled} required onChange={(event) => onChange?.('email', event.target.value)} onBlur={() => onBlur?.('email')} />}
        </Field>
        {fields.identity_gender_enabled && (
          <Field id={`${id}-gender`} label="Jenis kelamin (opsional)" error={errors?.gender}>
            {(aria) => (
              <NativeSelect {...aria} className="min-h-[52px] border-control-border bg-n0 text-base" value={value.gender} disabled={disabled} onChange={(event) => onChange?.('gender', event.target.value)} onBlur={() => onBlur?.('gender')}>
                <option value="">Pilih jenis kelamin</option>
                {Object.entries(RESPONDENT_GENDER_LABELS).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
              </NativeSelect>
            )}
          </Field>
        )}
        {fields.identity_age_enabled && (
          <Field id={`${id}-age`} label="Usia (opsional)" hint="Dalam tahun." error={errors?.age}>
            {(aria) => <TextInput {...aria} type="number" inputMode="numeric" min={RESPONDENT_AGE_MIN} max={RESPONDENT_AGE_MAX} step={1} value={value.age} disabled={disabled} onChange={(event) => onChange?.('age', event.target.value)} onBlur={() => onBlur?.('age')} />}
          </Field>
        )}
      </div>
    </section>
  );
}
