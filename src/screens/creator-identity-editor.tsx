'use client';

import { useRef, useState } from 'react';
import { Pencil } from 'runeicons-react/icons/Pencil';
import { Plus } from 'runeicons-react/icons/Plus';
import { Trash2 } from 'runeicons-react/icons/Trash2';
import { withIconClass } from '../components/rune-icon';
import { Field } from '../components/ui';
import { Button } from '../components/ui/button';
import { DialogFooter } from '../components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../components/ui/dropdown-menu';
import { Input } from '../components/ui/input';
import { NativeSelect } from '../components/ui/native-select';
import { Textarea } from '../components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '../components/ui/tooltip';
import { cn } from '../lib/utils';
import {
  BUILTIN_IDENTITY_KEYS, IDENTITY_LABELS, IDENTITY_LIMITS, IDENTITY_MODES, visibleIdentityFields,
  type CustomIdentityField, type IdentityKey, type IdentityMode, type IdentitySchema,
} from '../../server/identity-schema';
import { CREATOR_ENTER, CREATOR_MENU_OPEN, CREATOR_PRESS, CreatorButton, CreatorFormDialog, CreatorSwitch } from './creator-ui';

const PlusIcon = withIconClass(Plus);
const PencilIcon = withIconClass(Pencil);
const TrashIcon = withIconClass(Trash2);

export function CreatorIdentityEditor({ schema, onChange }: { schema: IdentitySchema; onChange: (schema: IdentitySchema) => void }) {
  const [editing, setEditing] = useState<CustomIdentityField | null>(null);
  const [optionsText, setOptionsText] = useState('');
  const [errors, setErrors] = useState<{ label?: string; options?: string }>({});
  const [addedKey, setAddedKey] = useState<IdentityKey | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const openingDialog = useRef(false);
  const existing = schema.custom.some(({ key }) => key === editing?.key);
  const visible = visibleIdentityFields({ identity_schema: schema });
  const hiddenBuiltins = BUILTIN_IDENTITY_KEYS.filter((key) => schema.builtins[key] === 'hidden');
  const hiddenCustom = schema.custom.filter(({ mode }) => mode === 'hidden');
  const canCreate = schema.custom.length < IDENTITY_LIMITS.fields;

  function open(field: CustomIdentityField | undefined, button: HTMLButtonElement | null) {
    opener.current = button;
    setErrors({});
    setOptionsText(field?.options.join('\n') ?? '');
    setEditing(field ?? { key: `id_${crypto.randomUUID().replaceAll('-', '')}`, label: '', mode: 'optional', type: 'text', options: [] });
  }

  function setMode(key: IdentityKey, mode: IdentityMode) {
    if (mode === 'hidden') addButton.current?.focus();
    if (key === 'name' || key === 'email' || key === 'gender' || key === 'age') {
      onChange({ ...schema, builtins: { ...schema.builtins, [key]: mode } });
    } else {
      onChange({ ...schema, custom: schema.custom.map((field) => field.key === key ? { ...field, mode } : field) });
    }
  }

  function showField(key: IdentityKey) {
    setAddedKey(key);
    setMode(key, 'optional');
  }

  function apply() {
    if (!editing) return;
    const label = editing.label.trim();
    const options = editing.type === 'single_choice' ? optionsText.split(/\r?\n/u).map((item) => item.trim()).filter(Boolean) : [];
    const otherLabels = [...Object.values(IDENTITY_LABELS), ...schema.custom.filter(({ key }) => key !== editing.key).map((field) => field.label)];
    const nextErrors: typeof errors = {};
    if (!label || /[\p{Cc}\p{Cs}]/u.test(label)) nextErrors.label = 'Isi nama kolom dalam satu baris.';
    else if (otherLabels.some((other) => other.toLowerCase() === label.toLowerCase())) nextErrors.label = 'Nama ini sudah dipakai. Isi nama lain.';
    if (editing.type === 'single_choice') {
      if (options.length < 2 || options.length > IDENTITY_LIMITS.options) nextErrors.options = `Isi 2 sampai ${IDENTITY_LIMITS.options} pilihan.`;
      else if (options.some((option) => option.length > IDENTITY_LIMITS.value || /[\p{Cc}\p{Cs}]/u.test(option))) nextErrors.options = `Isi maksimal ${IDENTITY_LIMITS.value} karakter per pilihan.`;
      else if (new Set(options.map((option) => option.toLowerCase())).size !== options.length) nextErrors.options = 'Isi pilihan yang berbeda di setiap baris.';
    }
    setErrors(nextErrors);
    if (nextErrors.label || nextErrors.options) {
      document.getElementById(nextErrors.label ? 'identity-edit-label' : 'identity-edit-options')?.focus();
      return;
    }
    const field = { ...editing, label, options };
    if (!existing && field.mode !== 'hidden') setAddedKey(field.key);
    onChange({ ...schema, custom: existing ? schema.custom.map((item) => item.key === field.key ? field : item) : [...schema.custom, field] });
    setEditing(null);
  }

  return (
    <section aria-labelledby="editor-identity-title" className="rounded-lg border border-n200 bg-n0 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 id="editor-identity-title" className="text-h3 font-bold text-ink">Identitas responden</h2>
          <p className="mt-1 text-body-sm text-ink-muted">
            {visible.length === 0 ? 'Formulir tidak meminta identitas responden.' : `Nama: ${IDENTITY_MODES[schema.builtins.name].toLocaleLowerCase('id')}.`}
          </p>
        </div>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button ref={addButton} type="button" variant="outline" className={cn('min-h-11 max-w-full whitespace-normal', CREATOR_MENU_OPEN, CREATOR_PRESS)} aria-label="Tambah kolom identitas">
              <PlusIcon aria-hidden="true" className="size-5" />
              Tambah kolom identitas
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-44" onCloseAutoFocus={(event) => {
            if (!openingDialog.current) return;
            event.preventDefault();
            openingDialog.current = false;
          }}>
            {hiddenBuiltins.map((key) => (
              <DropdownMenuItem key={key} className="min-h-9" onSelect={() => showField(key)}>{IDENTITY_LABELS[key]}</DropdownMenuItem>
            ))}
            {hiddenCustom.map(({ key, label }) => (
              <DropdownMenuItem key={key} className="min-h-9 wrap-anywhere" onSelect={() => showField(key)}>{label}</DropdownMenuItem>
            ))}
            {hiddenBuiltins.length + hiddenCustom.length > 0 && <DropdownMenuSeparator />}
            <DropdownMenuItem className="min-h-9" disabled={!canCreate} onSelect={() => {
              openingDialog.current = true;
              open(undefined, addButton.current);
            }}>
              <PlusIcon aria-hidden="true" />
              {canCreate ? 'Buat kolom sendiri' : `Batas ${IDENTITY_LIMITS.fields} kolom tambahan tercapai`}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {visible.length > 0 && (
        <ul className="mt-4 grid gap-2" role="list">
          {visible.map((field) => {
            const required = field.mode === 'required';
            const label = <>{field.label}{required && <span aria-hidden="true" className="text-danger"> *</span>}</>;
            return (
              <li key={field.key} className={cn(
                'flex flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-md border border-n200 bg-n50 px-3 py-2 sm:ps-4',
                field.key === addedKey && CREATOR_ENTER,
              )}>
                <div className="min-w-18 flex-1">
                  {'type' in field ? (
                    <Button type="button" variant="ghost" size="sm" className={cn('-ms-1 h-auto min-h-8 max-w-full justify-start gap-1 px-1 py-1 text-start text-body-sm font-semibold whitespace-normal text-ink', CREATOR_PRESS)} aria-label={`Edit kolom ${field.label}`} title={`Edit kolom ${field.label}`} onClick={(event) => open(field, event.currentTarget)}>
                      <span className="min-w-0 wrap-anywhere">{label}</span>
                      <PencilIcon aria-hidden="true" className="size-3 text-ink-muted" />
                    </Button>
                  ) : (
                    <p className="wrap-anywhere text-body-sm font-semibold text-ink">{label}</p>
                  )}
                </div>
                <div className="ms-auto flex items-center gap-2">
                  <CreatorSwitch label="Wajib dijawab" accessibleLabel={`Wajib dijawab: ${field.label}`} checked={required} onChange={(checked) => setMode(field.key, checked ? 'required' : 'optional')} />
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button type="button" variant="ghost" size="icon" className={cn('text-danger hover:bg-danger-soft hover:text-danger', CREATOR_PRESS)} aria-label={`Sembunyikan kolom ${field.label}`} onClick={() => setMode(field.key, 'hidden')}>
                        <TrashIcon aria-hidden="true" className="size-4" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent sideOffset={4} className="motion-reduce:animate-none">Sembunyikan dari formulir</TooltipContent>
                  </Tooltip>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p role="status" className="sr-only">
        {`${visible.length} kolom identitas ditampilkan kepada responden.`}
      </p>

      <CreatorFormDialog open={editing !== null} title={existing ? 'Edit kolom identitas' : 'Tambah kolom identitas'} description="Kolom ini hanya mengubah draf, bukan versi yang sudah terbit." onClose={() => setEditing(null)} onCloseAutoFocus={(event) => {
        event.preventDefault();
        (opener.current?.isConnected ? opener.current : addButton.current)?.focus();
      }}>
        {editing && (
          <form noValidate className="grid gap-4" onSubmit={(event) => { event.preventDefault(); apply(); }}>
            <Field id="identity-edit-label" label="Nama kolom" required error={errors.label}>
              {(aria) => <Input {...aria} value={editing.label} placeholder="Kelas" maxLength={IDENTITY_LIMITS.label} onChange={(event) => setEditing({ ...editing, label: event.target.value })} />}
            </Field>
            <Field id="identity-edit-type" label="Tipe kolom">
              {(aria) => <NativeSelect {...aria} value={editing.type} onChange={(event) => setEditing({ ...editing, type: event.target.value === 'single_choice' ? 'single_choice' : 'text' })}>
                <option value="text">Teks</option>
                <option value="single_choice">Pilihan tunggal</option>
              </NativeSelect>}
            </Field>
            {editing.type === 'single_choice' && (
              <Field id="identity-edit-options" label="Opsi jawaban" hint="Tulis satu pilihan per baris." required error={errors.options}>
                {(aria) => <Textarea {...aria} rows={4} value={optionsText} onChange={(event) => setOptionsText(event.target.value)} />}
              </Field>
            )}
            <div className="flex flex-wrap gap-x-5">
              <CreatorSwitch label="Tampilkan di formulir" checked={editing.mode !== 'hidden'} onChange={(checked) => setEditing({ ...editing, mode: checked ? 'optional' : 'hidden' })} />
              <CreatorSwitch label="Wajib dijawab" checked={editing.mode === 'required'} disabled={editing.mode === 'hidden'} onChange={(checked) => setEditing({ ...editing, mode: checked ? 'required' : 'optional' })} />
            </div>
            <DialogFooter>
              <CreatorButton type="button" variant="secondary" onClick={() => setEditing(null)}>Batal</CreatorButton>
              <CreatorButton type="submit">Simpan kolom</CreatorButton>
            </DialogFooter>
          </form>
        )}
      </CreatorFormDialog>
    </section>
  );
}
