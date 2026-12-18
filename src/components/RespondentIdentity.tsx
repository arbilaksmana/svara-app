import type { ChangeEvent } from 'react';
import { IDENTITY_LIMITS, visibleIdentityFields, type IdentityKey } from '../../server/identity-schema';
import { Field, TextInput } from './ui';
import { NativeSelect } from './ui/native-select';
import {
  EMPTY_IDENTITY, identityFieldLabel, RESPONDENT_AGE_MAX, RESPONDENT_AGE_MIN, RESPONDENT_GENDER_LABELS, RESPONDENT_NAME_MAX,
  type IdentityDraft, type IdentityErrors, type IdentityFields,
} from '../lib/respondent-identity';

export function RespondentIdentity({
  id = 'respondent', fields, value = EMPTY_IDENTITY, errors, onChange, onBlur,
}: {
  id?: string;
  fields: IdentityFields;
  value?: IdentityDraft;
  errors?: IdentityErrors;
  onChange?: (key: IdentityKey, value: string) => void;
  onBlur?: (key: IdentityKey) => void;
}) {
  const visible = visibleIdentityFields(fields);
  if (!visible.length) return null;
  return (
    <section aria-labelledby={`${id}-identity-title`} className="rounded-lg border border-n200 bg-n0 p-4 sm:p-5">
      <h2 id={`${id}-identity-title`} className="text-h3 font-bold text-ink">Identitas responden</h2>
      <p className="mt-1 text-body-sm text-ink-muted">Identitas yang Anda isi disimpan bersama jawaban.</p>
      <ul className="mt-4 grid gap-4" role="list">
        {visible.map((field) => {
          const { key, mode } = field;
          const fieldId = `${id}-${key}`;
          const label = identityFieldLabel(key, field.label);
          const required = mode === 'required';
          const options = key === 'gender' ? Object.entries(RESPONDENT_GENDER_LABELS)
            : 'type' in field && field.type === 'single_choice' ? field.options.map((option) => [option, option]) : null;
          const control = {
            name: key,
            value: value[key] ?? '',
            required,
            disabled: !onChange,
            onChange: (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => onChange?.(key, event.target.value),
            onBlur: () => onBlur?.(key),
          };
          return (
            <li key={key} className="min-w-0">
              <Field
                id={fieldId}
                label={label}
                labelClassName="min-w-0 wrap-anywhere"
                required={required}
                error={errors?.[key]}
                hint={key === 'age' ? 'Dalam tahun.' : undefined}
              >
                {(aria) => {
                  const inputProps = { ...aria, ...control };
                  if (options) {
                    return (
                      <NativeSelect {...inputProps} className="min-h-[52px] border-control-border bg-n0 text-base">
                        <option value="">{key === 'gender' ? 'Pilih jenis kelamin' : 'Pilih satu opsi'}</option>
                        {options.map(([code, text]) => <option key={code} value={code}>{text}</option>)}
                      </NativeSelect>
                    );
                  }
                  if (key === 'age') {
                    return <TextInput {...inputProps} className="bg-n0" type="number" inputMode="numeric" min={RESPONDENT_AGE_MIN} max={RESPONDENT_AGE_MAX} step={1} />;
                  }
                  return (
                    <TextInput {...inputProps} className="bg-n0"
                      type={key === 'email' ? 'email' : 'text'}
                      autoComplete={key === 'name' || key === 'email' ? key : undefined}
                      maxLength={key === 'email' ? 254 : key === 'name' ? RESPONDENT_NAME_MAX : IDENTITY_LIMITS.value}
                      placeholder={key === 'email' ? 'nama@domain' : undefined}
                    />
                  );
                }}
              </Field>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
