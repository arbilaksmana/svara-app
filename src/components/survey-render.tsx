'use client';

import type { CSSProperties, ReactNode } from 'react';
import { Radio } from './ui/radio';
import { cn } from '../lib/utils';
import { RichText } from './RichText';

export type SurveyQuestionType = 'likert' | 'short_text' | 'single_choice';

export const SURVEY_TITLE_CLASS = 'wrap-break-word text-h3 font-bold text-ink @3xs:text-h2 @md:text-h1';

export interface SurveyRenderOption {
  id: string;
  label: string;
  value: number | null;
}

export function scalePointLabel({ label, value }: Pick<SurveyRenderOption, 'label' | 'value'>, fallback?: number): string {
  const text = label.trim();
  const score = value ?? fallback;
  return score !== undefined && /^[+-]?\d+(?:[.,]\d+)?$/u.test(text) && Number(text.replace(',', '.')) === score ? '' : text;
}

/** Nama bagian yang ditampilkan. Data lama sering menyimpan prefix "Bagian 1 · "; prefix itu
 *  disembunyikan karena nomor bagian kini dihitung dari urutan kemunculan. */
export function sectionDisplayName(section: string): string {
  const trimmed = section.trim();
  if (!trimmed || /^bagian\s+\d+$/i.test(trimmed)) return '';
  return trimmed.replace(/^bagian\s+\d+\s*[·:—–-]\s*/i, '').trim();
}

export interface QuestionSection<T> {
  key: string;
  name: string;
  questions: T[];
}

/** Model data tetap `section` per pertanyaan; urutan bagian adalah urutan kemunculan pertanyaan. */
export function groupQuestionsBySection<T extends { section: string }>(items: T[]): Array<QuestionSection<T>> {
  const groups: Array<QuestionSection<T>> = [];
  const byKey = new Map<string, QuestionSection<T>>();
  for (const question of items) {
    const key = question.section.trim() || 'Bagian 1';
    let group = byKey.get(key);
    if (!group) {
      group = { key, name: sectionDisplayName(key), questions: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.questions.push(question);
  }
  return groups;
}

export function RequiredMark() {
  return (
    <>
      <span className="text-danger" title="Wajib dijawab" aria-hidden="true">*</span>
      <span className="sr-only"> (wajib)</span>
    </>
  );
}

export function QuestionHeading({ order, label, required }: { order: number; label: string; required: boolean }) {
  return (
    <legend className="max-w-full wrap-break-word text-body font-bold text-ink">
      {order}. {label}{required && <>{'\u00a0'}<RequiredMark /></>}
    </legend>
  );
}

export function QuestionHint({ hint, className }: { hint: string | null | undefined; className?: string }) {
  if (!hint?.trim()) return null;
  return <RichText value={hint} className={cn('mt-1 text-caption text-ink-muted', className)} />;
}

/** Kepala bagian yang sama untuk pratinjau dan formulir responden. Hitungan item hanya milik kanvas creator. */
export function SurveySectionHeader({
  index,
  name,
  tools,
  className,
}: {
  index: number;
  name: string;
  tools?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-wrap items-center gap-2.5 border-b border-n200 pb-3', className)}>
      <span className="inline-flex shrink-0 items-center rounded-full bg-action-soft px-2.5 py-0.5 text-caption font-semibold text-action">Bagian {index}</span>
      <span className="min-w-0 flex-1 wrap-break-word text-h3 font-bold text-ink">{name}</span>
      {tools}
    </div>
  );
}

/**
 * Pilihan jawaban dengan struktur visual tunggal. Mode interaktif dipakai responden;
 * mode non-interaktif dipakai kanvas creator/pratinjau dan dapat mengganti label menjadi input in-place.
 */
export function QuestionChoiceOptions({
  type,
  options,
  name,
  selectedId,
  onSelect,
  interactive = true,
  renderOptionLabel,
  renderOptionSuffix,
  ariaRequired,
  ariaInvalid,
  ariaDescribedBy,
}: {
  type: Exclude<SurveyQuestionType, 'short_text'>;
  options: SurveyRenderOption[];
  name: string;
  selectedId?: string | null;
  onSelect?: (optionId: string) => void;
  interactive?: boolean;
  renderOptionLabel?: (option: SurveyRenderOption, index: number) => ReactNode;
  renderOptionSuffix?: (option: SurveyRenderOption, index: number) => ReactNode;
  ariaRequired?: boolean;
  ariaInvalid?: boolean;
  /** Rujukan teks galat kelompok; dipasang pada tiap radio karena pembaca layar tidak membaca
   *  aria-describedby milik fieldset saat fokus berada pada radio di dalamnya. */
  ariaDescribedBy?: string;
}) {
  const isLikert = type === 'likert';

  if (isLikert) {
    if (!options.length) return null;
    const columns = `repeat(${options.length},minmax(0,1fr))`;
    const centerInset = `${100 / (options.length * 2)}%`;
    const labels = options.map((option, index) => scalePointLabel(option, index + 1));
    const adaptive = options.length > 7 || labels.some(Boolean);
    const dense = options.length >= 6 && labels.filter((label) => label.length > 24).length >= 3;
    const style: CSSProperties & { '--scale-columns': string } = { '--scale-columns': columns };
    return (
      <div className="@container w-full min-w-0">
        <div className={cn('relative', adaptive && !dense && '@xs:mx-3')}>
          {options.length > 1 && !dense && (
            <span
              aria-hidden="true"
              data-likert-connector="true"
              className={cn('absolute top-[11px] h-0.5 bg-n200', adaptive && 'hidden @xs:block')}
              style={{ left: centerInset, right: centerInset }}
            />
          )}
          <div className={cn('relative grid',
            adaptive ? 'grid-cols-1' : '[grid-template-columns:var(--scale-columns)]',
            adaptive && !dense && '@xs:[grid-template-columns:var(--scale-columns)]',
          )} style={style}>
            {options.map((option, index) => {
              const selected = selectedId === option.id;
              const inputId = `${name}-${option.id}`;
              const score = option.value ?? index + 1;
              const label = labels[index];
              const roomyEndpoint = options.length > 2 &&
                (index === 0 && !labels[1] || index === options.length - 1 && !labels[index - 1]);
              const scaleName = label ? `${score}, ${label}` : String(score);
              const content = (
                <>
                  {interactive && (
                    <Radio
                      id={inputId}
                      name={name}
                      value={option.id}
                      checked={selected}
                      aria-label={scaleName}
                      aria-required={ariaRequired || undefined}
                      aria-invalid={ariaInvalid || undefined}
                      aria-describedby={ariaDescribedBy}
                      className="peer sr-only"
                      onChange={() => onSelect?.(option.id)}
                    />
                  )}
                  <span aria-hidden="true" className="grid h-6 place-items-center">
                    <span
                      data-likert-dot="true"
                      className={cn(
                        'size-3 rounded-full border-2 border-n700 bg-n0 transition-[background-color,border-color,box-shadow]',
                        selected && 'border-action bg-action ring-2 ring-action/35',
                      )}
                    />
                  </span>
                  <span data-likert-score className="font-mono text-caption font-bold text-n700">{score}</span>
                  {label && (
                    <span data-likert-label className={cn(
                      'min-w-0 max-w-full wrap-break-word text-caption text-ink-muted',
                      adaptive && 'text-start',
                      adaptive && !dense && '@xs:mt-1 @xs:text-center',
                      roomyEndpoint && !dense && '@xs:w-max @xs:max-w-[calc(100%_+_1.25rem)]',
                    )}>
                      {renderOptionLabel ? renderOptionLabel(option, index) : label}
                    </span>
                  )}
                </>
              );
              const itemClass = cn(
                'relative z-10 min-h-11 min-w-0 items-center rounded-md px-0.5 has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-action/70',
                adaptive
                  ? 'grid grid-cols-[1.5rem_2.5rem_minmax(0,1fr)] gap-x-1 py-1'
                  : 'flex flex-col pb-1',
                adaptive && !dense && '@xs:flex @xs:flex-col @xs:pt-0',
              );
              return interactive ? (
                <label key={option.id} htmlFor={inputId} data-scale-adaptive={adaptive || undefined} className={cn(itemClass, 'cursor-pointer')}>
                  {content}
                </label>
              ) : (
                <div key={option.id} data-scale-adaptive={adaptive || undefined} className={itemClass}>
                  {content}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {options.map((option, index) => {
        const selected = selectedId === option.id;
        const inputId = `${name}-${option.id}`;
        const tileClass = cn(
          'flex min-h-[44px] min-w-0 items-center gap-3 rounded-lg border px-3 py-2 text-body-sm text-ink',
          interactive && 'cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-action',
          selected ? 'border-action bg-action-soft' : 'border-n200 bg-n50',
          interactive && !selected && 'hover:border-action-subtle hover:bg-action-soft/40',
        );
        const control = interactive ? (
          <Radio
            id={inputId}
            name={name}
            value={option.id}
            checked={selected}
            aria-required={ariaRequired || undefined}
            aria-invalid={ariaInvalid || undefined}
            aria-describedby={ariaDescribedBy}
            onChange={() => onSelect?.(option.id)}
          />
        ) : (
          <span aria-hidden="true" className="size-4.5 shrink-0 rounded-full border-2 border-n400" />
        );
        const content = (
          <>
            {control}
            <span className="min-w-0 flex-1 wrap-break-word">
              {renderOptionLabel ? renderOptionLabel(option, index) : option.label}
            </span>
            {renderOptionSuffix?.(option, index)}
          </>
        );
        return interactive ? (
          <label key={option.id} htmlFor={inputId} className={tileClass}>
            {content}
          </label>
        ) : (
          <div key={option.id} className={tileClass}>
            {content}
          </div>
        );
      })}
    </div>
  );
}
