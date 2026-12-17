import type { ReactNode } from 'react';
import type { ImportWarning } from '../../server/import-instrument/types';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { NativeSelect } from '../components/ui/native-select';
import { Textarea } from '../components/ui/textarea';
import { importSourceLabel } from '../lib/import-review';
import { IMPORT_TYPE_LABELS, MAX_IMPORT_OPTIONS, type ReviewOption, type ReviewQuestion } from './creator-import-draft';

export type ReviewFields = {
  id: (name: string) => string;
  error: (name: string) => string | undefined;
};

export function reviewAria(id: string, error: string | undefined, hintId?: string) {
  return {
    id,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': [error && `${id}-error`, hintId].filter(Boolean).join(' ') || undefined,
  };
}

export function ReviewError({ id, message }: { id: string; message?: string }) {
  return message ? <p id={`${id}-error`} className="text-sm font-medium text-destructive">{message}</p> : null;
}

export function ReviewField({ name, label, fields, hintId, children }: {
  name: string;
  label: string;
  fields: ReviewFields;
  hintId?: string;
  children: (props: ReturnType<typeof reviewAria>) => ReactNode;
}) {
  const id = fields.id(name);
  const error = fields.error(name);
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id}>{label}</Label>
      {children(reviewAria(id, error, hintId))}
      <ReviewError id={id} message={error} />
    </div>
  );
}

export function ReviewWarning({ warning }: { warning: ImportWarning }) {
  const location = importSourceLabel(warning.location);
  return (
    <li className="grid min-w-0 gap-1 wrap-anywhere">
      <p>{warning.message}{location ? ` (${location})` : ''}</p>
      {warning.excerpt && <p className="text-muted-foreground">{warning.excerpt}</p>}
    </li>
  );
}

export function ImportQuestionCard({ question, index, warnings, editing, fields, onToggle, onSkip, onChange, onAddOption, onRemoveOption }: {
  question: ReviewQuestion;
  index: number;
  warnings: ImportWarning[];
  editing: boolean;
  fields: ReviewFields;
  onToggle: () => void;
  onSkip: () => void;
  onChange: (patch: Partial<ReviewQuestion>) => void;
  onAddOption: () => void;
  onRemoveOption: (key: string) => void;
}) {
  const { key, type, label, section, hint, required, source, skipped, options } = question;
  const number = index + 1;
  const field = (name: string) => `${key}-${name}`;
  const location = importSourceLabel(source);
  const skipId = fields.id(field('skip'));
  const skipError = fields.error(field('skip'));

  function editOption(optionKey: string, patch: Partial<ReviewOption>) {
    onChange({ options: options.map((option) => option.key === optionKey ? { ...option, ...patch } : option) });
  }

  return (
    <li className="grid min-w-0 gap-3 rounded-lg border bg-background p-3 sm:p-4">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="grid min-w-0 flex-1 basis-52 gap-1 wrap-anywhere">
          <p className="text-xs font-medium text-muted-foreground">
            Pertanyaan {number}{location ? ` · ${location}` : ''}{skipped ? ' · Tidak disertakan' : ''}
          </p>
          <p className="text-sm font-semibold">{label.trim() || 'Belum ada teks pertanyaan'}</p>
          <p className="text-xs text-muted-foreground">
            {section.trim() || 'Tanpa bagian'} · {type ? IMPORT_TYPE_LABELS[type] : 'Tipe belum dipilih'}
            {options.length ? ` · ${options.length} pilihan` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!skipped && (
            <Button type="button" variant="outline" size="sm" id={fields.id(field('edit'))}
              aria-label={`${editing ? 'Tutup suntingan' : 'Sunting'} pertanyaan ${number}`}
              aria-expanded={editing} aria-controls={fields.id(field('editor'))} onClick={onToggle}>
              {editing ? 'Tutup suntingan' : 'Sunting'}
            </Button>
          )}
          {(skipped || editing || !type) && (
            <Button type="button" variant="ghost" size="sm" id={skipId}
              aria-label={`${skipped ? 'Sertakan kembali' : 'Lewati'} pertanyaan ${number}`}
              aria-describedby={skipError ? `${skipId}-error` : undefined} onClick={onSkip}>
              {skipped ? 'Sertakan kembali' : 'Lewati'}
            </Button>
          )}
        </div>
      </div>
      <ReviewError id={skipId} message={skipError} />
      {warnings.length > 0 && (
        <div className="grid gap-2 rounded-md bg-muted/70 p-3 text-sm">
          <p className="font-medium">Peringatan dari sumber</p>
          <ul className="grid gap-2">{warnings.map((warning) => <ReviewWarning key={warning.id} warning={warning} />)}</ul>
        </div>
      )}
      <div id={fields.id(field('editor'))} hidden={!editing || skipped}>
        {editing && !skipped && (
          <div className="grid min-w-0 gap-4 border-t pt-4">
            <ReviewField fields={fields} name={field('label')} label="Teks pertanyaan">
              {(aria) => <Textarea {...aria} rows={2} required value={label} onChange={(event) => onChange({ label: event.target.value })} />}
            </ReviewField>
            <div className="grid min-w-0 gap-4 sm:grid-cols-2">
              <ReviewField fields={fields} name={field('section')} label="Bagian">
                {(aria) => <Input {...aria} value={section} onChange={(event) => onChange({ section: event.target.value })} />}
              </ReviewField>
              <ReviewField fields={fields} name={field('type')} label="Tipe pertanyaan">
                {(aria) => (
                  <NativeSelect {...aria} required value={type ?? ''} onChange={(event) => {
                    const value = event.target.value;
                    onChange({ type: value === 'likert' || value === 'single_choice' || value === 'short_text' ? value : null });
                  }}>
                    <option value="">Pilih tipe pertanyaan</option>
                    {Object.entries(IMPORT_TYPE_LABELS).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
                  </NativeSelect>
                )}
              </ReviewField>
            </div>
            <ReviewField fields={fields} name={field('hint')} label="Petunjuk pertanyaan (opsional)">
              {(aria) => <Textarea {...aria} rows={2} value={hint} onChange={(event) => onChange({ hint: event.target.value })} />}
            </ReviewField>
            <Label className="min-h-8">
              <input type="checkbox" checked={required} onChange={(event) => onChange({ required: event.target.checked })} />
              Wajib dijawab
            </Label>
            {(type !== 'short_text' || options.length > 0) && (
              <fieldset className="grid min-w-0 gap-3">
                <legend className="mb-2 text-sm font-semibold">Pilihan jawaban</legend>
                {type === 'short_text' ? (
                  <>
                    <p className="text-sm text-muted-foreground">Jawaban singkat tidak memakai pilihan. Hapus pilihan lama hanya jika teks bebas sesuai dengan sumber.</p>
                    <Button type="button" variant="outline" size="sm" className="justify-self-start"
                      {...reviewAria(fields.id(field('clear-options')), fields.error(field('clear-options')))}
                      onClick={() => onChange({ options: [] })}>Hapus semua pilihan</Button>
                    <ReviewError id={fields.id(field('clear-options'))} message={fields.error(field('clear-options'))} />
                  </>
                ) : (
                  <p id={fields.id(field('score-help'))} className="text-sm text-muted-foreground">
                    {type === 'likert' ? 'Isi skor yang berbeda untuk setiap pilihan skala.' :
                      'Biarkan skor kosong jika pilihan tidak perlu diberi skor.'}
                  </p>
                )}
                {options.map((option, optionIndex) => {
                  const n = optionIndex + 1;
                  const prefix = field(`option-${option.key}`);
                  return (
                    <div key={option.key} className="grid min-w-0 items-start gap-2 rounded-md border p-2 sm:grid-cols-[minmax(0,1fr)_7rem_auto]">
                      <ReviewField fields={fields} name={`${prefix}-label`} label={`Label pilihan ${n}`}>
                        {(aria) => <Input {...aria} required value={option.label} onChange={(event) => editOption(option.key, { label: event.target.value })} />}
                      </ReviewField>
                      <ReviewField fields={fields} name={`${prefix}-score`} label={`Skor pilihan ${n}`}
                        hintId={type === 'short_text' ? undefined : fields.id(field('score-help'))}>
                        {(aria) => <Input {...aria} inputMode="decimal" required={type === 'likert'} value={option.score}
                          onChange={(event) => editOption(option.key, { score: event.target.value })} />}
                      </ReviewField>
                      <Button type="button" variant="ghost" size="sm" className="justify-self-start sm:mt-6" aria-label={`Hapus pilihan ${n}`}
                        onClick={() => onRemoveOption(option.key)}>Hapus</Button>
                    </div>
                  );
                })}
                {type !== 'short_text' && (
                  <>
                    <Button type="button" variant="outline" size="sm" className="justify-self-start" disabled={options.length >= MAX_IMPORT_OPTIONS}
                      {...reviewAria(fields.id(field('add-option')), fields.error(field('add-option')))}
                      onClick={onAddOption}>Tambah pilihan</Button>
                    <ReviewError id={fields.id(field('add-option'))} message={fields.error(field('add-option'))} />
                  </>
                )}
              </fieldset>
            )}
          </div>
        )}
      </div>
    </li>
  );
}
