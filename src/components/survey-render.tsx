'use client';

import type { ReactNode } from 'react';
import { Radio } from './ui/radio';
import { cn } from '../lib/utils';

export type SurveyQuestionType = 'likert' | 'short_text' | 'single_choice';

export interface SurveyRenderOption {
  id: string;
  label: string;
  value: number | null;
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
  return <p className={cn('mt-1 wrap-break-word text-caption text-ink-muted', className)}>{hint}</p>;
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
    <div className={cn('flex items-center gap-2 border-b-2 border-ink px-1 pb-2', className)}>
      <span className="shrink-0 text-caption font-bold uppercase tracking-wide text-action">Bagian {index}</span>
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
}) {
  const isLikert = type === 'likert';
  return (
    <div className={isLikert ? 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,5.5rem),1fr))] gap-1.5' : 'flex flex-col gap-2'}>
      {options.map((option, index) => {
        const selected = selectedId === option.id;
        const inputId = `${name}-${option.id}`;
        const tileClass = cn(
          'flex min-h-[44px] min-w-0 rounded-lg border text-body-sm text-ink',
          isLikert ? 'flex-col items-center gap-1 px-1.5 py-1.5 text-center' : 'items-center gap-3 px-3 py-2',
          interactive && 'cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-action',
          selected ? 'border-action bg-action-soft' : 'border-n200 bg-n50',
          interactive && !selected && 'hover:border-action-subtle hover:bg-action-soft/40',
        );
        const scaleName = isLikert
          ? `${option.value ?? index + 1}${option.label.trim() ? `, ${option.label.trim()}` : ''}`
          : undefined;
        const control = interactive ? (
          <Radio
            id={inputId}
            name={name}
            value={option.id}
            checked={selected}
            aria-label={scaleName}
            aria-required={ariaRequired || undefined}
            aria-invalid={ariaInvalid || undefined}
            className={isLikert && option.value !== null ? 'peer sr-only' : undefined}
            onChange={() => onSelect?.(option.id)}
          />
        ) : (
          <span aria-hidden="true" className={isLikert ? 'sr-only' : 'size-4.5 shrink-0 rounded-full border-2 border-n400'} />
        );
        const content = (
          <>
            {control}
            {isLikert && option.value !== null && (
              <span className={cn(
                'grid min-h-6 min-w-6 max-w-full place-items-center rounded-full bg-n0 px-1 wrap-break-word font-mono text-caption font-bold text-n700',
                selected && 'bg-action text-white',
              )}>
                {option.value}
              </span>
            )}
            {(!isLikert || renderOptionLabel || option.label.trim()) && (
              <span className={cn('min-w-0 wrap-break-word', isLikert ? 'w-full text-caption' : 'flex-1')}>
                {renderOptionLabel ? renderOptionLabel(option, index) : option.label}
              </span>
            )}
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
