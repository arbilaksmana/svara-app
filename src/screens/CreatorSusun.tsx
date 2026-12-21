'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowDown } from 'runeicons-react/icons/ArrowDown';
import { ArrowUp } from 'runeicons-react/icons/ArrowUp';
import { Copy } from 'runeicons-react/icons/Copy';
import { GripVertical } from 'runeicons-react/icons/GripVertical';
import { Plus } from 'runeicons-react/icons/Plus';
import { Trash2 } from 'runeicons-react/icons/Trash2';
import { Shell } from '../components/Shell';
import { useToast } from '../components/Toast';
import type { ImportReviewAction } from '../../server/import-review-model';
import { ImportedDraftNotes, ImportedQuestionNotes } from './ImportedDraftNotes';
import { withIconClass } from '../components/rune-icon';
import { CREATOR_ENTER, CREATOR_MENU_OPEN, CREATOR_PRESS, CreatorActionLink, CreatorBanner, CreatorButton, CreatorConfirmDialog, CreatorSwitch } from './creator-ui';
import { ROUTES } from '../lib/routes';
import { MissingSurvey } from './CreatorCore';
import { Input } from '../components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { Textarea } from '../components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '../components/ui/tooltip';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../components/ui/dropdown-menu';
import { MoreHorizontalLocal } from '../components/icons-local';
import { QuestionChoiceOptions, SURVEY_TITLE_CLASS, groupQuestionsBySection, scalePointLabel, sectionDisplayName } from '../components/survey-render';
import { RichTextEditor } from '../components/RichTextEditor';
import { SurveyImageFigure } from '../components/SurveyImage';
import { CreatorIdentityEditor } from './creator-identity-editor';
import { identitySchemaFor } from '../../server/identity-schema';
import { SurveyImageEditor } from './survey-image-editor';
import { editorVersionFor, findSurvey, publishedVersionFor, surveyImages, versionsFor } from '../lib/fixtures/surveys';
import { ApiError, managerSurveyImageUrl, updateSurveyImportReview } from '../lib/api';
import { canManageAs, saveDraftWithDetail, useStore } from '../lib/store';
import { applyGeneratedQuestionCodes, generatedQuestionCodeMap } from '../lib/editor-sync';
import { appendImportedInstructions, importSourceLabel, useImportReview } from '../lib/import-review';
import { createSerialSaver } from '../lib/serial-saver';
import { NavigationGuardProvider } from '../lib/navigation-guard';
import { SURVEY_FIELD_LIMIT } from '../lib/survey-field-limits';
import { cn } from '../lib/utils';
import {
  QUESTION_TYPE_CONFIG,
  SurveyWorkspaceChrome,
  TYPE_OPTIONS,
  VersionChipPills,
  loadDraft,
  payloadFor,
  versionChipsFor,
  type EditDraft,
  type EditOption,
  type EditQuestion,
  type SaveState,
} from './creator-workspace';
import type { QuestionType } from '../lib/types';

export { payloadFor, versionChipsFor } from './creator-workspace';

const PlusIcon = withIconClass(Plus);
const CopyIcon = withIconClass(Copy);
const TrashIcon = withIconClass(Trash2);
const UpIcon = withIconClass(ArrowUp);
const DownIcon = withIconClass(ArrowDown);
const GripIcon = withIconClass(GripVertical);
const MoreIcon = withIconClass(MoreHorizontalLocal);

type ScaleDirection = 'ascending' | 'descending';

type PendingConfirm =
  | { kind: 'question'; key: string; label: string }
  | { kind: 'section'; key: string; name: string; count: number }
  | { kind: 'type'; key: string; type: QuestionType; count: number }
  | { kind: 'scale'; key: string; count: number; direction: ScaleDirection };

let keySequence = 0;
function nextKey(prefix: string) {
  keySequence += 1;
  return `${prefix}-${Date.now().toString(36)}-${keySequence}`;
}

export function withPositionalValues<T extends { value: number | null }>(options: T[]): T[] {
  return options.map((option, index) => ({ ...option, value: index + 1 }));
}

/**
 * Memindahkan opsi tanpa mengubah makna jawaban lama. Bila seluruh nilai masih posisional
 * 1..n, nilai dihitung ulang mengikuti posisi baru; bila ada nilai legacy yang tidak beraturan,
 * nilai tetap melekat pada labelnya dan tidak dinormalisasi diam-diam.
 */
export function moveOptionPreservingValueSemantics<T extends { value: number | null }>(options: T[], from: number, to: number): T[] {
  if (from < 0 || from >= options.length || to < 0 || to >= options.length || from === to) return [...options];
  const moved = moveItem(options, from, to);
  const positional = options.every((option, index) => option.value === index + 1);
  return positional ? withPositionalValues(moved) : moved;
}

export function retryDelayForAttempt(attempt: number): number {
  return Math.min(15000, 1000 * 2 ** Math.max(0, attempt));
}

export function SaveFailureBanner({ state, message, onRetry }: { state: 'error' | 'conflict'; message: string; onRetry: () => void }) {
  return (
    <CreatorBanner tone={state === 'conflict' ? 'warning' : 'danger'} title={state === 'conflict' ? 'Perubahan belum disimpan' : 'Penyimpanan gagal'}>
      {message}
      <div className="mt-2 flex flex-wrap gap-2">
        {state === 'error' ? <CreatorButton variant="secondary" onClick={onRetry}>Coba lagi</CreatorButton> : null}
        {state === 'conflict' ? <CreatorButton variant="secondary" onClick={() => window.location.reload()}>Muat ulang</CreatorButton> : null}
      </div>
    </CreatorBanner>
  );
}

export function sectionNameChangeFor(value: string, ownKey: string, keys: string[], preferred: number): { renameTo: string | null; draft: string | null; conflictIndex: number | null } {
  const conflictIndex = sectionNameConflict(value, ownKey, keys);
  if (conflictIndex !== null) return { renameTo: null, draft: value, conflictIndex };
  const trimmed = value.trim();
  if (!trimmed) return { renameTo: unusedSectionKey(keys.filter((key) => key !== ownKey), preferred), draft: null, conflictIndex: null };
  if (value !== trimmed) return { renameTo: null, draft: value, conflictIndex: null };
  return { renameTo: trimmed, draft: null, conflictIndex: null };
}

export function sectionNameCommitFor(value: string, ownKey: string, keys: string[], preferred: number): { renameTo: string | null; draft: string | null; conflictIndex: number | null } {
  const conflictIndex = sectionNameConflict(value, ownKey, keys);
  if (conflictIndex !== null) return { renameTo: null, draft: value, conflictIndex };
  const trimmed = value.trim();
  return { renameTo: trimmed || unusedSectionKey(keys.filter((key) => key !== ownKey), preferred), draft: null, conflictIndex: null };
}

export function pruneSectionNameDrafts(drafts: Record<string, string>, keys: string[]): Record<string, string> {
  return Object.fromEntries(Object.entries(drafts).filter(([key]) => keys.includes(key)));
}

export type PendingFocusTarget =
  | { kind: 'question'; key: string }
  | { kind: 'section'; index: number }
  | { kind: 'option-menu'; questionKey: string; optionKey: string }
  | { kind: 'add-option' | 'import-score'; questionKey: string };

export function focusTargetSelector(target: PendingFocusTarget): string {
  if (target.kind === 'question') return `[data-question-key="${target.key}"] textarea[aria-label^="Label pertanyaan"]`;
  if (target.kind === 'section') return `textarea[aria-label="Nama bagian ${target.index + 1}"]`;
  if (target.kind === 'option-menu') return `[data-question-key="${target.questionKey}"] [data-option-menu-key="${target.optionKey}"]`;
  if (target.kind === 'import-score') return `[data-question-key="${target.questionKey}"] [data-import-score-control]`;
  return `[data-question-key="${target.questionKey}"] [data-add-option="${target.questionKey}"]`;
}


/** Nilai opsi yang menyimpang dari penomoran posisi 1..n; null berarti tidak perlu peringatan. */
export function nonSequentialOptionValues(question: EditQuestion): Array<number | null> | null {
  if (!QUESTION_TYPE_CONFIG[question.type].choice || question.options.length === 0) return null;
  const values = question.options.map((option) => option.value);
  return values.every((value, index) => value === index + 1) ? null : values;
}

/** Rentang standar memakai nilai berurutan antara 0/1 dan 2..10, maksimal 10 titik. */
export function scaleRangeForOptions(options: Array<{ value: number | null }>): { kind: 'standard'; start: number; end: number } | { kind: 'nonstandard' } {
  if (options.length < 2 || options.length > 10) return { kind: 'nonstandard' };
  const start = options[0]?.value;
  const end = options.at(-1)?.value;
  if (start == null || end == null) return { kind: 'nonstandard' };
  const low = Math.min(start, end);
  const high = Math.max(start, end);
  if ((low !== 0 && low !== 1) || high < 2 || high > low + 9) return { kind: 'nonstandard' };
  const step = end < start ? -1 : 1;
  const sequential = options.every((option, index) => option.value === start + step * index);
  return sequential ? { kind: 'standard', start, end } : { kind: 'nonstandard' };
}

/** Perubahan batas mempertahankan kedua ujung; pembalikan arah hanya mengganti skor per posisi. */
export function scaleOptionsForRange(options: EditOption[], start: number, end: number, preserveMiddle = true): EditOption[] {
  const step = end < start ? -1 : 1;
  const previous = preserveMiddle ? scaleRangeForOptions(options) : null;
  if (previous?.kind === 'standard' && previous.end === start && previous.start === end) {
    return options.map((option, index) => ({ ...option, label: scalePointLabel(option), value: start + step * index }));
  }
  const first = options[0];
  const last = options.length > 1 ? options.at(-1) : undefined;
  const middleByValue = new Map<number, EditOption>();
  options.slice(1, -1).forEach((option) => {
    if (option.value !== null && !middleByValue.has(option.value)) middleByValue.set(option.value, option);
  });
  return Array.from({ length: Math.abs(end - start) + 1 }, (_, index) => {
    const value = start + step * index;
    const existing = value === start ? first : value === end ? last : preserveMiddle ? middleByValue.get(value) : undefined;
    return { key: existing?.key ?? nextKey('o'), label: existing ? scalePointLabel(existing) : '', value };
  });
}

function inferScaleDirection(options: EditOption[]): ScaleDirection | null {
  let direction: ScaleDirection | null = null;
  let previous: number | null = null;
  for (const { value } of options) {
    if (value === null) continue;
    if (previous !== null && value !== previous) {
      const step = value < previous ? 'descending' : 'ascending';
      if (direction && direction !== step) return null;
      direction = step;
    }
    previous = value;
  }
  return direction;
}

export function normalizedScaleOptions(options: EditOption[], direction: ScaleDirection): { options: EditOption[]; dropped: number } {
  const descending = direction === 'descending';
  const lowEdge = descending ? options.at(-1) : options[0];
  const low = lowEdge?.value === 0 && options.length >= 3 ? 0 : 1;
  // If trimming is necessary, preserve both endpoint labels.
  const kept = options.length > 10 ? [...options.slice(0, 9), ...options.slice(-1)] : options;
  const high = low + Math.max(2, kept.length) - 1;
  const start = descending ? high : low;
  const end = descending ? low : high;
  return {
    options: kept.length < 2
      ? scaleOptionsForRange(kept, start, end)
      : kept.map((option, index) => ({ ...option, label: scalePointLabel(option), value: start + (descending ? -index : index) })),
    dropped: options.length - kept.length,
  };
}

export function scaleHasLegacyMiddleLabels(options: EditOption[]): boolean {
  return options.slice(1, -1).some((option, index) => scalePointLabel(option, index + 2) !== '');
}

/** Catatan eksplisit untuk draf lama; normalisasi hanya terjadi saat creator menekan tombolnya. */
export function OptionSequenceNotice({ values, onReorder }: { values: Array<number | null>; onReorder: () => void }) {
  const shown = values.map((value) => value ?? '—').join(', ');
  return (
    <div className="mt-3 rounded-lg border border-n200 bg-warning-soft p-3">
      <p className="text-caption text-ink">Nilai opsi tidak berurutan ({shown}).</p>
      <CreatorButton type="button" variant="secondary" className="mt-2 min-h-10 px-3" onClick={onReorder}>Urutkan ulang 1–{values.length}</CreatorButton>
    </div>
  );
}

export function sectionNameConflict(name: string, ownKey: string, keys: string[]): number | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  const index = keys.findIndex((key) => key !== ownKey && (key.trim() === trimmed || (sectionDisplayName(key) !== '' && sectionDisplayName(key).toLowerCase() === trimmed.toLowerCase())));
  return index >= 0 ? index : null;
}

export function unusedSectionKey(keys: string[], preferred: number): string {
  if (!keys.includes(`Bagian ${preferred}`)) return `Bagian ${preferred}`;
  let n = 1;
  while (keys.includes(`Bagian ${n}`)) n += 1;
  return `Bagian ${n}`;
}

export function deleteFocusTarget(questionKeys: string[], deletedKeys: string[]): string {
  const first = questionKeys.findIndex((key) => deletedKeys.includes(key));
  const remaining = questionKeys.filter((key) => !deletedKeys.includes(key));
  return (first >= 0 ? remaining[first] ?? remaining[first - 1] : undefined) ?? 'empty';
}

export function typeChangeDroppedOptionCount(question: EditQuestion, type: QuestionType): number {
  if (QUESTION_TYPE_CONFIG[question.type].choice && !QUESTION_TYPE_CONFIG[type].choice) return question.options.length;
  if (question.type === 'single_choice' && type === 'likert') return Math.max(0, question.options.length - 5);
  return 0;
}

export function typeChangeDropsOptions(question: EditQuestion, type: QuestionType): boolean {
  return typeChangeDroppedOptionCount(question, type) > 0;
}

export function withQuestionType(question: EditQuestion, type: QuestionType): EditQuestion {
  const options = QUESTION_TYPE_CONFIG[type].choice
    ? type === 'likert' && question.type === 'single_choice'
      ? scaleOptionsForRange(question.options, 1, 5, false)
      : type === 'single_choice' && question.type === 'likert'
        ? question.options.map((option, index) => ({ ...option, label: option.label.trim() || String(option.value ?? index + 1), value: index + 1 }))
        : (question.options.length ? question.options : defaultQuestion(question.section, type).options)
    : [];
  return { ...question, type, options };
}

function defaultQuestion(section: string, type: QuestionType, sectionKey?: string): EditQuestion {
  const config = QUESTION_TYPE_CONFIG[type];
  return {
    key: nextKey('q'), code: '', type, required: true, section, section_key: sectionKey, label: '', hint: '', dimension_code: '', direction: null,
    options: config.defaultOptions.map((label, index) => ({ key: nextKey('o'), label, value: index + 1 })),
  };
}

function moveItem<T>(items: T[], from: number, to: number): T[] {
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export function dragShiftDirection(keys: string[], dragKey: string, overKey: string, key: string): 'up' | 'down' | null {
  if (key === dragKey) return null;
  const dragIndex = keys.indexOf(dragKey);
  const overIndex = keys.indexOf(overKey);
  const keyIndex = keys.indexOf(key);
  if (dragIndex < 0 || overIndex < 0 || keyIndex < 0) return null;
  if (dragIndex < overIndex && keyIndex > dragIndex && keyIndex <= overIndex) return 'up';
  if (dragIndex > overIndex && keyIndex >= overIndex && keyIndex < dragIndex) return 'down';
  return null;
}

function useAutoHeightTextarea(value: string, enabled = true) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    if (!enabled || !ref.current) return;
    if (window.CSS?.supports?.('field-sizing', 'content')) {
      ref.current.style.height = '';
      return;
    }
    ref.current.style.height = '0px';
    ref.current.style.height = `${ref.current.scrollHeight}px`;
  }, [enabled, value]);
  return ref;
}

function InlineInput({ value, onChange, onBlur, placeholder, className, ariaLabel, multiline = false, invalid = false, describedBy, maxLength }: {
  value: string; onChange: (value: string) => void; onBlur?: (value: string) => void; placeholder?: string; className?: string; ariaLabel: string; multiline?: boolean; invalid?: boolean; describedBy?: string; maxLength?: number;
}) {
  const ref = useAutoHeightTextarea(value, multiline);
  const cls = cn('h-auto w-full min-w-0 border-0 bg-transparent p-0 text-inherit shadow-none outline-none placeholder:text-n400', className);
  return multiline
    ? <Textarea ref={ref} value={value} maxLength={maxLength} aria-label={ariaLabel} aria-invalid={invalid || undefined} aria-describedby={describedBy} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} onBlur={(event) => onBlur?.(event.target.value)} className={cn(cls, 'min-h-0 resize-none overflow-hidden [field-sizing:content]')} rows={1} />
    : <Input value={value} maxLength={maxLength} aria-label={ariaLabel} aria-invalid={invalid || undefined} aria-describedby={describedBy} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} onBlur={(event) => onBlur?.(event.target.value)} className={cls} />;
}

function InlineLabelInput({ value, onChange, placeholder, ariaLabel, required }: {
  value: string; onChange: (value: string) => void; placeholder: string; ariaLabel: string; required: boolean;
}) {
  return (
    <span className="relative block min-w-0 flex-1 text-body font-bold text-ink md:text-body">
      <span aria-hidden="true" className="block whitespace-pre-wrap wrap-break-word">
        {value ? value : <span className="text-n400">{placeholder}</span>}
        {required && <>{'\u00a0'}<span className="text-danger">*</span></>}
      </span>
      <textarea
        rows={1}
        value={value}
        maxLength={SURVEY_FIELD_LIMIT.questionLabel}
        aria-label={ariaLabel}
        onChange={(event) => onChange(event.target.value)}
        className="absolute inset-0 h-full w-full resize-none overflow-hidden whitespace-pre-wrap wrap-break-word border-0 bg-transparent p-0 text-transparent caret-ink shadow-none outline-none [font-family:inherit] [font-size:inherit] [font-weight:inherit] [letter-spacing:inherit] [line-height:inherit] focus-visible:ring-[3px] focus-visible:ring-ring/50"
      />
    </span>
  );
}

function InlineOptionInput({ value, align, ariaLabel, onChange }: { value: string; align: 'center' | 'left'; ariaLabel: string; onChange: (value: string) => void }) {
  const ref = useAutoHeightTextarea(value);
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      maxLength={SURVEY_FIELD_LIMIT.optionLabel}
      aria-label={ariaLabel}
      onClick={(event) => event.stopPropagation()}
      onChange={(event) => onChange(event.target.value)}
      className={cn('block h-auto min-h-0 w-full min-w-0 resize-none overflow-hidden border-0 bg-transparent p-0 text-inherit shadow-none outline-none [field-sizing:content] [font-size:inherit] [line-height:inherit] focus-visible:ring-[3px] focus-visible:ring-ring/50', align === 'center' ? 'text-center' : 'text-left')}
    />
  );
}

const SAVE_FIELD_LABEL: Record<string, string> = {
  title: 'Judul survei',
  purpose: 'Tujuan survei',
  object_label: 'Objek survei',
  instructions: 'Petunjuk pengisian',
  hint: 'Petunjuk pertanyaan',
  dimension_code: 'Dimensi pertanyaan',
  group_code: 'Kode grup pertanyaan',
  identity_schema: 'Identitas responden',
};

/** Pesan banner autosave; 422 server yang membawa `details.field` menyebut isiannya langsung. */
export function saveErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 422 && error.details && typeof error.details === 'object') {
    const details = error.details as { field?: unknown; max?: unknown };
    if (typeof details.field === 'string') {
      const label = SAVE_FIELD_LABEL[details.field] ?? `Isian ${details.field}`;
      if (typeof details.max === 'number') return `${label} maksimal ${details.max} karakter.`;
      return `${label} ditolak server: ${error.message}`;
    }
  }
  return error instanceof Error ? error.message : 'Draf gagal disimpan.';
}

function IconButton({ label, icon: Icon, onClick, disabled, danger = false }: { label: string; icon: typeof PlusIcon; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className={cn('grid size-11 place-items-center rounded-md text-n600 hover:bg-n100 disabled:opacity-35', CREATOR_PRESS, danger && 'text-danger hover:bg-danger-soft')}>
          <Icon className="size-4" />
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function optionMenuItems(direction: 'horizontal' | 'vertical', state: { canDelete: boolean; canMoveUp: boolean; canMoveDown: boolean }): Array<{ id: 'move-back' | 'move-forward' | 'delete'; label: string; destructive?: boolean; disabledReason?: string | null }> {
  const horizontal = direction === 'horizontal';
  return [
    {
      id: 'move-back',
      label: horizontal ? 'Geser ke kiri' : 'Naikkan',
      disabledReason: state.canMoveUp ? null : horizontal ? 'Opsi paling kiri' : 'Opsi paling atas',
    },
    {
      id: 'move-forward',
      label: horizontal ? 'Geser ke kanan' : 'Turunkan',
      disabledReason: state.canMoveDown ? null : horizontal ? 'Opsi paling kanan' : 'Opsi paling bawah',
    },
    {
      id: 'delete',
      label: 'Hapus opsi',
      destructive: true,
      disabledReason: state.canDelete ? null : 'Minimal 2 opsi',
    },
  ];
}

export function OptionEditControls({ questionIndex, optionIndex, optionKey, direction, canDelete, canMoveUp, canMoveDown, onMoveUp, onMoveDown, onDelete }: {
  questionIndex: number;
  optionIndex: number;
  optionKey: string;
  direction: 'horizontal' | 'vertical';
  canDelete: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDelete: () => void;
}) {
  const number = optionIndex + 1;
  const questionNumber = questionIndex + 1;
  const items = optionMenuItems(direction, { canDelete, canMoveUp, canMoveDown });
  const actions = [onMoveUp, onMoveDown, onDelete];
  return (
    <span className={cn('flex items-center', direction === 'horizontal' ? 'justify-center' : 'shrink-0')} onClick={(event) => event.stopPropagation()}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`Atur opsi ${number} pertanyaan ${questionNumber}`}
            title={`Atur opsi ${number} pertanyaan ${questionNumber}`}
            data-option-menu-key={optionKey}
            className={cn('grid size-11 max-w-full shrink-0 place-items-center rounded-md text-n600 hover:bg-n100', CREATOR_MENU_OPEN, CREATOR_PRESS)}
          >
            <MoreIcon className="size-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align={direction === 'horizontal' ? 'center' : 'end'} className="w-56 overscroll-contain">
          {items.map((item, itemIndex) => (
            <Fragment key={item.id}>
              {item.id === 'delete' && <DropdownMenuSeparator />}
              <DropdownMenuItem
                disabled={Boolean(item.disabledReason)}
                variant={item.destructive ? 'destructive' : 'default'}
                onSelect={() => actions[itemIndex]?.()}
              >
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span>{item.label}</span>
                  {item.disabledReason && <span className="text-caption text-muted-foreground">{item.disabledReason}</span>}
                </span>
              </DropdownMenuItem>
            </Fragment>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}

function scaleDirectionLabel(direction: ScaleDirection) {
  return direction === 'descending' ? 'Turun' : 'Naik';
}

function ScaleDirectionSelect({ direction, onChange, scoreFocus = false }: {
  direction: ScaleDirection | null;
  onChange: (direction: ScaleDirection) => void;
  scoreFocus?: boolean;
}) {
  return (
    <>
      <span className="text-caption font-bold text-n600">Arah skor</span>
      <Select value={direction ?? ''} onValueChange={(value) => {
        if (value === 'ascending' || value === 'descending') onChange(value);
      }}>
        <SelectTrigger aria-label="Arah skor" data-import-score-control={scoreFocus || undefined} className="w-full">
          <SelectValue placeholder="Pilih arah skor">{direction ? scaleDirectionLabel(direction) : undefined}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="ascending">Naik</SelectItem>
          <SelectItem value="descending">Turun</SelectItem>
        </SelectContent>
      </Select>
    </>
  );
}

export function ScaleRangeEditor({ question, questionIndex, onRangeChange, onEndpointLabelChange, onNormalize }: {
  question: Pick<EditQuestion, 'key' | 'options'>;
  questionIndex: number;
  onRangeChange: (start: number, end: number) => void;
  onEndpointLabelChange: (end: 'start' | 'end', value: string) => void;
  onNormalize: (direction: ScaleDirection) => void;
}) {
  const [chosenDirection, setChosenDirection] = useState<ScaleDirection | null>(null);
  const range = scaleRangeForOptions(question.options);
  const legacyMiddle = scaleHasLegacyMiddleLabels(question.options);
  if (range.kind === 'nonstandard') {
    const inferredDirection = inferScaleDirection(question.options);
    const direction = inferredDirection ?? chosenDirection;
    return (
      <div className="mt-3 rounded-lg border border-n200 bg-warning-soft p-3" onClick={(event) => event.stopPropagation()}>
        <p className="text-body-sm font-bold text-ink">Rentang tidak standar</p>
        <p className="mt-1 text-caption text-ink">Penyesuaian mengganti skor dengan angka berurutan tanpa mengubah urutan pilihan.</p>
        {legacyMiddle && <p className="mt-2 text-caption text-ink-muted">Label titik tengah dari versi sebelumnya tetap tampil ke responden.</p>}
        {!inferredDirection && (
          <div className="mt-3 flex max-w-48 flex-col gap-1">
            <ScaleDirectionSelect direction={chosenDirection} onChange={setChosenDirection} scoreFocus />
          </div>
        )}
        <CreatorButton
          type="button"
          variant="secondary"
          className="mt-3 min-h-10 whitespace-normal px-3"
          data-import-score-control={inferredDirection ? true : undefined}
          disabled={!direction}
          onClick={() => { if (direction) onNormalize(direction); }}
        >
          {inferredDirection ? `Sesuaikan ke rentang ${scaleDirectionLabel(inferredDirection).toLowerCase()}` : 'Sesuaikan ke rentang'}
        </CreatorButton>
      </div>
    );
  }
  const first = question.options[0];
  const last = question.options.at(-1);
  const startLabel = first ? scalePointLabel(first) : '';
  const endLabel = last ? scalePointLabel(last) : '';
  const descending = range.start > range.end;
  const high = Math.max(range.start, range.end);
  const low = Math.min(range.start, range.end);
  const lowValues = high === 10 ? [1] : [0, 1];
  const highValues = Array.from({ length: low === 0 ? 8 : 9 }, (_, index) => index + 2);
  return (
    <div className="@container mt-3 rounded-lg border border-n200 bg-n50 p-3" onClick={(event) => event.stopPropagation()}>
      <p role="status" className="text-body-sm font-bold text-ink">{`Dari ${range.start} sampai ${range.end}`}</p>
      <div className="mt-2 grid grid-cols-2 gap-3 @sm:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-caption font-bold text-n600">Nilai awal</span>
          <Select value={String(range.start)} onValueChange={(value) => onRangeChange(Number(value), range.end)}>
            <SelectTrigger aria-label="Nilai awal skala" data-import-score-control className="w-full"><SelectValue>{range.start}</SelectValue></SelectTrigger>
            <SelectContent>
              {(descending ? highValues : lowValues).map((value) => <SelectItem key={value} value={String(value)}>{value}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-caption font-bold text-n600">Nilai akhir</span>
          <Select value={String(range.end)} onValueChange={(value) => onRangeChange(range.start, Number(value))}>
            <SelectTrigger aria-label="Nilai akhir skala" className="w-full"><SelectValue>{range.end}</SelectValue></SelectTrigger>
            <SelectContent>
              {(descending ? lowValues : highValues).map((value) => <SelectItem key={value} value={String(value)}>{value}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="col-span-2 flex min-w-0 flex-col gap-1 @sm:col-span-1">
          <ScaleDirectionSelect direction={descending ? 'descending' : 'ascending'} onChange={() => onRangeChange(range.end, range.start)} />
        </div>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-caption text-n600">
          <span className="font-bold">{range.start} Label (opsional)</span>
          <Textarea rows={1} className="min-h-9 resize-none wrap-break-word [field-sizing:content]" value={startLabel} maxLength={SURVEY_FIELD_LIMIT.optionLabel} onChange={(event) => onEndpointLabelChange('start', event.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-caption text-n600">
          <span className="font-bold">{range.end} Label (opsional)</span>
          <Textarea rows={1} className="min-h-9 resize-none wrap-break-word [field-sizing:content]" value={endLabel} maxLength={SURVEY_FIELD_LIMIT.optionLabel} onChange={(event) => onEndpointLabelChange('end', event.target.value)} />
        </label>
      </div>
      {legacyMiddle && <p className="mt-3 text-caption text-ink-muted">Label titik tengah dari versi sebelumnya tetap tampil ke responden.</p>}
      <p className="sr-only">Pengaturan rentang untuk pertanyaan {questionIndex + 1}</p>
    </div>
  );
}

export function SusunPage({ id }: { id: string }) {
  const router = useRouter();
  const notify = useToast();
  const { revision, session } = useStore();
  void revision;
  const survey = findSurvey(id);
  const canManage = canManageAs(session, survey);
  const { review: importReview, failed: importReviewFailed, refresh: refreshImportReview } = useImportReview(id, canManage && !!survey);
  const [importReviewBusy, setImportReviewBusy] = useState(false);
  const [importActionError, setImportActionError] = useState<{ change: ImportReviewAction; message: string } | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const [notesToDelete, setNotesToDelete] = useState<{
    change: ImportReviewAction; count: number; trigger: HTMLButtonElement; fallback: HTMLElement | null;
  } | null>(null);
  const notesReturnFocus = useRef<HTMLElement | null>(null);
  const [draft, setDraft] = useState<EditDraft>(() => loadDraft(id));
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [addedQuestionKey, setAddedQuestionKey] = useState<string | null>(null);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [dragSectionKey, setDragSectionKey] = useState<string | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const [dragOverSectionKey, setDragOverSectionKey] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const focusAfterConfirmRef = useRef<string | null>(null);
  const pendingFocusRef = useRef<PendingFocusTarget | null>(null);
  const [sectionNameDrafts, setSectionNameDrafts] = useState<Record<string, string>>({});
  const draftRef = useRef(draft);
  const saveStateRef = useRef(saveState);
  const baseUpdatedAtRef = useRef<string | null>(survey?.updated_at ?? null);
  draftRef.current = draft;
  saveStateRef.current = saveState;
  const setDraftSynced = useCallback((recipe: (current: EditDraft) => EditDraft) => {
    const next = recipe(draftRef.current);
    draftRef.current = next;
    setDraft(next);
  }, []);

  const saver = useMemo(() => createSerialSaver<EditDraft>(async (snapshot) => {
    const payload = payloadFor(snapshot, baseUpdatedAtRef.current);
    const { detail } = await saveDraftWithDetail(id, payload);
    if (detail.importReviewChanged) void refreshImportReview();
    baseUpdatedAtRef.current = detail.survey.updated_at ?? baseUpdatedAtRef.current;
    const targetVersion = detail.versions.find((version) => version.status === 'draft')
      ?? detail.versions.find((version) => version.id === detail.survey.current_version_id);
    const serverQuestions = detail.questions
      .filter((question) => question.version_id === targetVersion?.id)
      .sort((a, b) => a.order - b.order);
    const generatedCodes = generatedQuestionCodeMap(snapshot.questions, payload.questions, serverQuestions);
    if (generatedCodes.size > 0) {
      setDraftSynced((current) => ({ ...current, questions: applyGeneratedQuestionCodes(current.questions, generatedCodes) }));
    }
  }), [id, refreshImportReview, setDraftSynced]);

  async function updateImportReview(change: ImportReviewAction, focus: HTMLElement | null) {
    if (importReviewBusy) return false;
    setImportReviewBusy(true);
    setImportActionError(null);
    try {
      await updateSurveyImportReview(id, change);
      focus?.focus({ preventScroll: true });
      await refreshImportReview();
      notify(change.action === 'check_score' ? 'Skor ditandai sudah dicek.' : 'Catatan impor dihapus.');
      return true;
    } catch (error) {
      const fallback = change.action === 'check_score'
        ? 'Skor belum ditandai. Coba lagi.'
        : 'Catatan belum dihapus. Coba lagi.';
      setImportActionError({ change, message: error instanceof ApiError && error.status < 500 && !error.code.startsWith('http_') ? error.message : fallback });
      return false;
    } finally {
      setImportReviewBusy(false);
    }
  }

  const mutate = (recipe: (current: EditDraft) => EditDraft) => {
    saver.markDirty();
    setDraftSynced(recipe);
    setSaveState('dirty');
    setSaveMessage(null);
  };
  const focusImportField = (label: 'Judul survei' | 'Petunjuk pengisian' | 'Tambah kolom identitas') => {
    const field = editorRef.current?.querySelector<HTMLElement>(`[aria-label="${label}"]`);
    field?.scrollIntoView({ block: 'center' });
    field?.focus({ preventScroll: true });
  };
  const addImportedInstructions = (text: string) => {
    const current = draftRef.current.instructions;
    const next = appendImportedInstructions(current, text);
    if (next === null) {
      notify(`Petunjuk maksimal ${SURVEY_FIELD_LIMIT.instructions.toLocaleString('id-ID')} karakter. Persingkat petunjuk atau salin bagian cuplikan yang diperlukan.`, 'danger');
      return;
    }
    if (next !== current) mutate((draft) => ({ ...draft, instructions: next }));
    notify(next === current ? 'Teks ini sudah ada di petunjuk pengisian.' : 'Teks ditambahkan ke petunjuk pengisian.', next === current ? 'info' : 'success');
    focusImportField('Petunjuk pengisian');
  };
  const updateQuestion = (key: string, patch: Partial<EditQuestion>) => mutate((current) => ({
    ...current,
    questions: current.questions.map((question) => question.key === key ? { ...question, ...patch } : question),
  }));
  const updateOption = (questionKey: string, optionKey: string, patch: Partial<EditOption>) => mutate((current) => ({
    ...current,
    questions: current.questions.map((question) => question.key === questionKey ? {
      ...question,
      options: question.options.map((option) => option.key === optionKey ? { ...option, ...patch } : option),
    } : question),
  }));

  const syncServerUpdatedAt = useCallback(() => {
    baseUpdatedAtRef.current = findSurvey(id)?.updated_at ?? baseUpdatedAtRef.current;
  }, [id]);

  const persist = useCallback(async (): Promise<boolean> => {
    if (saveStateRef.current === 'conflict') return false;
    setSaveState('saving');
    try {
      await saver.flush(() => draftRef.current);
      if (saver.hasUnsaved()) return false;
      baseUpdatedAtRef.current = findSurvey(id)?.updated_at ?? baseUpdatedAtRef.current;
      setSaveState('saved');
      setSaveMessage(null);
      setRetryAttempt(0);
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setSaveState('conflict');
        setSaveMessage(error.message);
        setRetryAttempt(0);
      } else {
        setSaveState('error');
        setSaveMessage(saveErrorMessage(error));
      }
      return false;
    }
  }, [id, saver]);

  useEffect(() => {
    if (!canManage || saveState !== 'dirty') return;
    const timer = window.setTimeout(() => void persist(), 1500);
    return () => window.clearTimeout(timer);
  }, [draft, saveState, canManage, persist]);

  useEffect(() => {
    if (!canManage || saveState !== 'error' || !saver.hasUnsaved()) return;
    const timer = window.setTimeout(() => {
      setRetryAttempt((current) => current + 1);
      void persist();
    }, retryDelayForAttempt(retryAttempt));
    return () => window.clearTimeout(timer);
  }, [canManage, saveState, retryAttempt, saver, persist]);

  useEffect(() => {
    const flushPendingSave = () => {
      if (!saver.hasUnsaved() || saveStateRef.current === 'conflict') return;
      void saver.flush(() => draftRef.current).catch(() => undefined);
    };
    window.addEventListener('pagehide', flushPendingSave);
    return () => {
      window.removeEventListener('pagehide', flushPendingSave);
      flushPendingSave();
    };
  }, [saver]);

  useEffect(() => {
    const target = pendingFocusRef.current;
    if (!target) return;
    const questionKey = target.kind === 'question'
      ? target.key
      : target.kind !== 'section'
        ? target.questionKey
        : null;
    if (questionKey && selectedKey !== questionKey) return;
    const element = document.querySelector<HTMLElement>(focusTargetSelector(target));
    if (!element) return;
    if (target.kind === 'import-score') element.scrollIntoView({ block: 'center' });
    element.focus();
    pendingFocusRef.current = null;
  }, [draft, selectedKey]);

  function openImportScore(questionKey: string) {
    const target = { kind: 'import-score', questionKey } as const;
    const control = editorRef.current?.querySelector<HTMLElement>(focusTargetSelector(target));
    if (control) {
      control.scrollIntoView({ block: 'center' });
      control.focus({ preventScroll: true });
    } else {
      pendingFocusRef.current = target;
      setSelectedKey(questionKey);
    }
  }

  const retrySave = useCallback(() => {
    setRetryAttempt(0);
    void persist();
  }, [persist]);

  const navigateAfterFlush = useCallback((href: string) => {
    if (saveStateRef.current === 'conflict') {
      if (window.confirm('Perubahan belum disimpan karena konflik versi. Tinggalkan halaman dan abaikan perubahan lokal?')) router.push(href);
      return;
    }
    void persist().then((saved) => { if (saved) router.push(href); });
  }, [persist, router]);

  if (!survey || !canManage) return <Shell kind="creator" title="Ruang kerja survei"><MissingSurvey /></Shell>;

  const sections = groupQuestionsBySection(draft.questions);
  const sectionKeys = sections.map((section) => section.key);
  const editorVersion = editorVersionFor(id);
  const versionChips = versionChipsFor(publishedVersionFor(id), editorVersion);
  const versionImages = surveyImages.filter((image) => image.version_id === editorVersion?.id);
  const imageFor = (ownerType: 'question' | 'section' | 'survey', ownerKey: string | undefined) => ownerKey ? versionImages.find((image) => image.owner_type === ownerType && image.owner_key === ownerKey) : undefined;
  const banner = imageFor('survey', 'banner');
  const publishedByVersion = new Map(versionsFor(id).map((version) => [version.id, version.published_at !== null]));
  const imageLocked = (image: (typeof versionImages)[number] | undefined) => Boolean(image && surveyImages.some((candidate) =>
    candidate.owner_type === image.owner_type
    && candidate.owner_key === image.owner_key
    && candidate.sha256 === image.sha256
    && publishedByVersion.get(candidate.version_id) === true,
  ));

  function renameSection(oldKey: string, name: string) {
    mutate((current) => ({ ...current, questions: current.questions.map((question) => question.section === oldKey ? { ...question, section: name } : question) }));
    const nextKeys = sectionKeys.map((key) => key === oldKey ? name : key);
    setSectionNameDrafts((current) => {
      const next = { ...current };
      delete next[oldKey];
      return pruneSectionNameDrafts(next, nextKeys);
    });
  }
  function moveQuestion(key: string, delta: -1 | 1) {
    mutate((current) => {
      const index = current.questions.findIndex((question) => question.key === key);
      const target = index + delta;
      if (index < 0 || target < 0 || target >= current.questions.length) return current;
      const questions = moveItem(current.questions, index, target);
      const neighbor = questions[target + delta] ?? questions[target - delta];
      if (neighbor) questions[target] = { ...questions[target], section: neighbor.section, section_key: neighbor.section_key };
      return { ...current, questions };
    });
  }
  function moveOption(questionKey: string, optionIndex: number, delta: -1 | 1) {
    const optionKey = draft.questions.find((question) => question.key === questionKey)?.options[optionIndex]?.key;
    if (optionKey) pendingFocusRef.current = { kind: 'option-menu', questionKey, optionKey };
    mutate((current) => ({
      ...current,
      questions: current.questions.map((question) => question.key === questionKey
        ? { ...question, options: moveOptionPreservingValueSemantics(question.options, optionIndex, optionIndex + delta) }
        : question),
    }));
  }
  function deleteOption(questionKey: string, optionKey: string) {
    const question = draft.questions.find((item) => item.key === questionKey);
    const optionIndex = question?.options.findIndex((option) => option.key === optionKey) ?? -1;
    const neighbor = optionIndex >= 0 ? question?.options[optionIndex + 1] ?? question?.options[optionIndex - 1] : undefined;
    pendingFocusRef.current = neighbor
      ? { kind: 'option-menu', questionKey, optionKey: neighbor.key }
      : { kind: 'add-option', questionKey };
    mutate((current) => ({
      ...current,
      questions: current.questions.map((item) => item.key === questionKey
        ? { ...item, options: withPositionalValues(item.options.filter((option) => option.key !== optionKey)) }
        : item),
    }));
  }
  function moveSection(key: string, delta: -1 | 1) {
    mutate((current) => {
      const groups = groupQuestionsBySection(current.questions);
      const index = groups.findIndex((group) => group.key === key);
      const target = index + delta;
      if (index < 0 || target < 0 || target >= groups.length) return current;
      return { ...current, questions: moveItem(groups, index, target).flatMap((group) => group.questions) };
    });
  }
  function moveSectionTo(key: string, targetIndex: number) {
    mutate((current) => {
      const groups = groupQuestionsBySection(current.questions);
      const index = groups.findIndex((group) => group.key === key);
      if (index < 0 || targetIndex < 0 || targetIndex >= groups.length || index === targetIndex) return current;
      return { ...current, questions: moveItem(groups, index, targetIndex).flatMap((group) => group.questions) };
    });
  }
  function duplicateQuestion(key: string) {
    const copyKey = nextKey('q');
    mutate((current) => {
      const index = current.questions.findIndex((question) => question.key === key);
      const source = current.questions[index];
      if (!source) return current;
      const copy = {
        ...source, key: copyKey, code: '', copiedFromCode: source.code || source.copiedFromCode,
        options: source.options.map((option) => ({ ...option, key: nextKey('o') })),
      };
      const questions = [...current.questions];
      questions.splice(index + 1, 0, copy);
      return { ...current, questions };
    });
    setAddedQuestionKey(copyKey);
  }
  function deleteQuestion(key: string) {
    const question = draft.questions.find((item) => item.key === key);
    setPendingConfirm({ kind: 'question', key, label: question?.label.trim() || 'Pertanyaan tanpa label' });
  }
  function stableSectionKey(current: EditDraft, sectionName: string): string {
    return current.questions.find((question) => question.section === sectionName)?.section_key || nextKey('sec');
  }
  function addQuestion(sectionKey: string, type: QuestionType) {
    const question = defaultQuestion(sectionKey, type, stableSectionKey(draftRef.current, sectionKey));
    mutate((current) => {
      const index = current.questions.map((item) => item.section).lastIndexOf(sectionKey);
      const questions = [...current.questions];
      questions.splice(index + 1, 0, question);
      return { ...current, questions };
    });
    pendingFocusRef.current = { kind: 'question', key: question.key };
    setAddedQuestionKey(question.key);
    setSelectedKey(question.key);
  }
  function addSection() {
    const question = defaultQuestion(unusedSectionKey(sectionKeys, sections.length + 1), 'likert', nextKey('sec'));
    mutate((current) => ({ ...current, questions: [...current.questions, question] }));
    pendingFocusRef.current = { kind: 'section', index: sections.length };
    setAddedQuestionKey(question.key);
    setSelectedKey(question.key);
  }
  function deleteSection(key: string) {
    const section = sections.find((item) => item.key === key);
    const index = sections.findIndex((item) => item.key === key);
    setPendingConfirm({ kind: 'section', key, name: section?.name || `Bagian ${index + 1}`, count: section?.questions.length ?? 0 });
  }

  function changeQuestionType(question: EditQuestion, type: QuestionType) {
    if (type === question.type) return;
    if (typeChangeDropsOptions(question, type)) {
      setPendingConfirm({ kind: 'type', key: question.key, type, count: typeChangeDroppedOptionCount(question, type) });
      return;
    }
    updateQuestion(question.key, withQuestionType(question, type));
  }

  function changeScaleRange(question: EditQuestion, start: number, end: number) {
    updateQuestion(question.key, { options: scaleOptionsForRange(question.options, start, end) });
  }

  function changeScaleEndpointLabel(question: EditQuestion, end: 'start' | 'end', value: string) {
    const targetIndex = end === 'start' ? 0 : question.options.length - 1;
    updateQuestion(question.key, {
      options: question.options.map((option, index) => index === targetIndex ? { ...option, label: value } : option),
    });
  }

  function normalizeScale(question: EditQuestion, direction: ScaleDirection) {
    const normalized = normalizedScaleOptions(question.options, direction);
    if (normalized.dropped > 0) {
      setPendingConfirm({ kind: 'scale', key: question.key, count: normalized.dropped, direction });
      return;
    }
    pendingFocusRef.current = { kind: 'import-score', questionKey: question.key };
    updateQuestion(question.key, { options: normalized.options });
  }

  async function confirmPendingAction() {
    if (!pendingConfirm) return;
    if (pendingConfirm.kind === 'question') {
      const { key } = pendingConfirm;
      focusAfterConfirmRef.current = deleteFocusTarget(draft.questions.map((question) => question.key), [key]);
      mutate((current) => ({ ...current, questions: current.questions.filter((question) => question.key !== key) }));
      if (selectedKey === key) setSelectedKey(null);
      setPendingConfirm(null);
      return;
    }
    if (pendingConfirm.kind === 'type') {
      const { key, type } = pendingConfirm;
      mutate((current) => ({ ...current, questions: current.questions.map((question) => question.key === key ? withQuestionType(question, type) : question) }));
      setPendingConfirm(null);
      return;
    }
    if (pendingConfirm.kind === 'scale') {
      const { key, direction } = pendingConfirm;
      pendingFocusRef.current = { kind: 'import-score', questionKey: key };
      mutate((current) => ({
        ...current,
        questions: current.questions.map((question) => question.key === key
          ? { ...question, options: normalizedScaleOptions(question.options, direction).options }
          : question),
      }));
      setPendingConfirm(null);
      return;
    }
    if (pendingConfirm.kind === 'section') {
      const { key } = pendingConfirm;
      focusAfterConfirmRef.current = deleteFocusTarget(draft.questions.map((question) => question.key), draft.questions.filter((question) => question.section === key).map((question) => question.key));
      mutate((current) => ({ ...current, questions: current.questions.filter((question) => question.section !== key) }));
      if (selectedKey && draft.questions.find((question) => question.key === selectedKey)?.section === key) setSelectedKey(null);
      setPendingConfirm(null);
      return;
    }
  }

  return (
    <NavigationGuardProvider dirty={saver.hasUnsaved()} message="Perubahan survei belum disimpan. Perubahan akan disimpan dulu sebelum berpindah halaman." navigate={navigateAfterFlush}>
    <Shell kind="creator" title="Ruang kerja survei">
      <SurveyWorkspaceChrome
        id={id}
        activeTab="susun"
        draft={draft}
        saveState={saveState}
        persist={persist}
        getBaseUpdatedAt={() => baseUpdatedAtRef.current}
        onServerChange={syncServerUpdatedAt}
        onTitleChange={(value) => mutate((current) => ({ ...current, title: value }))}
      />
      {saveMessage && (saveState === 'conflict' || saveState === 'error') && <div className="mt-4"><SaveFailureBanner state={saveState} message={saveMessage} onRetry={retrySave} /></div>}
      {survey.status === 'archived' && (
        <div className="mt-4">
          <CreatorBanner tone="warning" title="Survei diarsipkan">
            Survei tidak menerima jawaban. Mengubah pertanyaan membuat draf baru dan mengeluarkannya dari arsip.
            <div className="mt-2"><CreatorActionLink to={ROUTES.creatorHistory(id)} variant="secondary">Pulihkan di Riwayat versi</CreatorActionLink></div>
          </CreatorBanner>
        </div>
      )}

      <div ref={editorRef} data-survey-workspace="editor" className="mx-auto mt-5 flex w-full max-w-[720px] flex-col gap-5 pb-6" onClick={(event) => {
        // Klik di luar kartu pertanyaan menutup panel pengaturan yang terbuka; klik di dalam kartu
        // (termasuk kontrolnya) tidak mengubah seleksi karena artikel menangani sendiri.
        if (!(event.target as Element).closest('article[data-question-key]')) setSelectedKey(null);
      }}>
        {versionChips.length > 0 && (
          <VersionChipPills chips={versionChips} className="flex-wrap justify-end self-end" />
        )}
        {importReview && <ImportedDraftNotes review={importReview} busy={importReviewBusy} questions={draft.questions} instructions={draft.instructions}
          onEditTitle={() => focusImportField('Judul survei')}
          onEditInstructions={() => focusImportField('Petunjuk pengisian')}
          onEditIdentity={() => focusImportField('Tambah kolom identitas')}
          onUseInstructions={addImportedInstructions}
          onQuestionNotes={Object.values(importReview.questions).some((note) => note.notes.length || note.needsScoreCheck)
            ? () => {
              const note = editorRef.current?.querySelector<HTMLElement>('[data-import-question-notes]');
              note?.scrollIntoView({ block: 'start' });
              note?.focus({ preventScroll: true });
            }
            : undefined}
          onDismiss={(trigger) => {
            setImportActionError(null);
            setNotesToDelete({
              change: { versionId: importReview.versionId, action: 'dismiss_document' }, count: importReview.pending.length,
              trigger, fallback: editorRef.current?.querySelector('[aria-label="Judul survei"]') ?? null,
            });
          }} />}
        {importReviewFailed && <div className="flex flex-wrap items-center gap-2 text-body-sm">
          Catatan impor belum dapat dimuat.
          <CreatorButton variant="secondary" onClick={() => void refreshImportReview()}>Coba lagi</CreatorButton>
        </div>}
        <section className="rounded-lg border border-n200 bg-n0 p-5 sm:p-6">
          {banner && (
            <div className="mb-4">
              <SurveyImageEditor
                surveyId={id}
                image={banner}
                ownerType="survey"
                ownerKey="banner"
                label="Banner survei"
                locked={imageLocked(banner)}
                removeLocked={false}
                onBeforeUpload={persist}
                onServerChange={syncServerUpdatedAt}
              />
            </div>
          )}
          <div className="flex items-start gap-3">
            <div className="@container min-w-0 flex-1">
              <InlineInput value={draft.title} maxLength={SURVEY_FIELD_LIMIT.title} ariaLabel="Judul survei" placeholder="Judul survei" multiline onChange={(value) => mutate((current) => ({ ...current, title: value }))} className={cn(SURVEY_TITLE_CLASS, 'md:text-h3')} />
            </div>
            {!banner && (
              <div className="shrink-0">
                <SurveyImageEditor
                  surveyId={id}
                  image={undefined}
                  ownerType="survey"
                  ownerKey="banner"
                  label="Banner survei"
                  onBeforeUpload={persist}
                  onServerChange={syncServerUpdatedAt}
                  compactTrigger
                />
              </div>
            )}
          </div>
          <div className="mt-3"><RichTextEditor value={draft.purpose} ariaLabel="Tujuan survei" placeholder="Tujuan survei" onChange={(value) => mutate((current) => ({ ...current, purpose: value }))} textClassName="text-body text-ink md:text-body" /></div>
          <div className="mt-3"><RichTextEditor value={draft.instructions} ariaLabel="Petunjuk pengisian" placeholder="Petunjuk pengisian" onChange={(value) => mutate((current) => ({ ...current, instructions: value }))} textClassName="text-body-sm text-ink-muted md:text-body-sm" /></div>
        </section>

        <CreatorIdentityEditor schema={identitySchemaFor(draft)} onChange={(identity_schema) => mutate((current) => ({
          ...current,
          identity_schema,
          identity_gender_enabled: identity_schema.builtins.gender !== 'hidden',
          identity_age_enabled: identity_schema.builtins.age !== 'hidden',
        }))} />

        {sections.map((section, sectionIndex) => (
          <section key={section.questions[0]?.key ?? section.key} aria-label={`Bagian ${sectionIndex + 1}`} className={cn('flex flex-col gap-4 rounded-lg transition-[transform,box-shadow,border-color] duration-200 ease-out', dragSectionKey === section.key && 'relative z-10 shadow-overlay motion-safe:scale-[1.01]', dragSectionKey && dragOverSectionKey && dragShiftDirection(sections.map((item) => item.key), dragSectionKey, dragOverSectionKey, section.key) === 'up' && 'motion-safe:-translate-y-4', dragSectionKey && dragOverSectionKey && dragShiftDirection(sections.map((item) => item.key), dragSectionKey, dragOverSectionKey, section.key) === 'down' && 'motion-safe:translate-y-4')} onDragOver={(event) => { if (!dragSectionKey) return; event.preventDefault(); setDragOverSectionKey(section.key); }} onDrop={() => { if (dragSectionKey) moveSectionTo(dragSectionKey, sectionIndex); setDragSectionKey(null); setDragOverSectionKey(null); }}>
            <div className="flex items-center gap-1">
              <span draggable aria-hidden="true" onDragStart={() => setDragSectionKey(section.key)} onDragEnd={() => { setDragSectionKey(null); setDragOverSectionKey(null); }} className="hidden cursor-grab text-n400 sm:block"><GripIcon className="size-4" /></span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-col gap-1 border-b-2 border-ink px-1 pb-2 sm:flex-row sm:items-center sm:gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="shrink-0 text-caption font-bold uppercase tracking-wide text-action">Bagian {sectionIndex + 1}</span>
                    <InlineInput
                      value={sectionNameDrafts[section.key] ?? sectionDisplayName(section.key)}
                      ariaLabel={`Nama bagian ${sectionIndex + 1}`}
                      multiline
                      maxLength={SURVEY_FIELD_LIMIT.section}
                      invalid={sectionNameDrafts[section.key] !== undefined && sectionNameConflict(sectionNameDrafts[section.key], section.key, sectionKeys) !== null}
                      describedBy={sectionNameDrafts[section.key] !== undefined && sectionNameConflict(sectionNameDrafts[section.key], section.key, sectionKeys) !== null ? `nama-bagian-galat-${sectionIndex + 1}` : undefined}
                      onChange={(value) => {
                        const result = sectionNameChangeFor(value, section.key, sectionKeys, sectionIndex + 1);
                        if (result.draft !== null) {
                          setSectionNameDrafts((current) => ({ ...current, [section.key]: result.draft ?? value }));
                          return;
                        }
                        setSectionNameDrafts((current) => { const next = { ...current }; delete next[section.key]; return next; });
                        if (result.renameTo !== null && result.renameTo !== section.key) renameSection(section.key, result.renameTo);
                      }}
                      onBlur={(value) => {
                        if (sectionNameDrafts[section.key] === undefined) return;
                        const result = sectionNameCommitFor(value, section.key, sectionKeys, sectionIndex + 1);
                        if (result.conflictIndex !== null) return;
                        setSectionNameDrafts((current) => { const next = { ...current }; delete next[section.key]; return next; });
                        if (result.renameTo !== null && result.renameTo !== section.key) renameSection(section.key, result.renameTo);
                      }}
                      className="flex-1 wrap-break-word text-h3 font-bold text-ink md:text-h3"
                    />
                  </div>
                  <div className="flex shrink-0 items-center justify-end gap-1">
                    <span className="me-1 hidden text-caption text-ink-muted sm:inline">{section.questions.length} pertanyaan</span>
                    <IconButton label={`Naikkan bagian ${sectionIndex + 1}`} icon={UpIcon} disabled={sectionIndex === 0} onClick={() => moveSection(section.key, -1)} />
                    <IconButton label={`Turunkan bagian ${sectionIndex + 1}`} icon={DownIcon} disabled={sectionIndex === sections.length - 1} onClick={() => moveSection(section.key, 1)} />
                    <IconButton label={`Hapus bagian ${sectionIndex + 1}`} icon={TrashIcon} danger onClick={() => deleteSection(section.key)} />
                  </div>
                </div>
                {sectionNameDrafts[section.key] !== undefined && (() => {
                  const conflict = sectionNameConflict(sectionNameDrafts[section.key], section.key, sectionKeys);
                  return conflict === null ? null : (
                    <p id={`nama-bagian-galat-${sectionIndex + 1}`} className="mt-1 px-1 text-caption text-danger">Nama ini sudah dipakai Bagian {conflict + 1}. Pakai nama lain.</p>
                  );
                })()}
              </div>
            </div>

            {(() => {
              const sectionKey = section.questions[0]?.section_key;
              const image = imageFor('section', sectionKey);
              // Gambar section lama tetap dirender agar versi legacy tidak berubah, tetapi tab Bagian
              // tidak lagi menyediakan kontrol upload/edit. Upload baru juga ditolak server.
              return image ? (
                <div className="px-1">
                  <SurveyImageFigure image={image} src={managerSurveyImageUrl(id, image.id)} className="max-h-72 w-auto" />
                </div>
              ) : null;
            })()}

            {section.questions.map((question) => {
              const questionIndex = draft.questions.findIndex((item) => item.key === question.key);
              const isSelected = selectedKey === question.key;
              const questionImage = imageFor('question', question.code);
              const imported = importReview?.questions[question.code];
              const sourceLocation = imported && importSourceLabel(imported.source);
              const questionShift = dragKey && dragOverKey ? dragShiftDirection(draft.questions.map((item) => item.key), dragKey, dragOverKey, question.key) : null;
              return (
                <article key={question.key} data-question-key={question.key} onClick={() => setSelectedKey(question.key)} onFocusCapture={(event) => {
                  if (event.target instanceof HTMLElement && !event.target.closest('[data-import-question-notes]')) setSelectedKey(question.key);
                }} onDragOver={(event) => { if (!dragKey) return; event.preventDefault(); setDragOverKey(question.key); }} onDrop={() => {
                  if (!dragKey || dragKey === question.key) return;
                  mutate((current) => {
                    const from = current.questions.findIndex((item) => item.key === dragKey);
                    const to = current.questions.findIndex((item) => item.key === question.key);
                    if (from < 0 || to < 0) return current;
                    const questions = moveItem(current.questions, from, to);
                    questions[to] = { ...questions[to], section: question.section, section_key: question.section_key };
                    return { ...current, questions };
                  });
                  setDragKey(null);
                  setDragOverKey(null);
                }} className={cn('rounded-lg border bg-n0 p-4 transition-[transform,box-shadow,border-color] duration-200 ease-out sm:p-5', isSelected ? 'border-action ring-2 ring-action/20' : 'border-n200 hover:border-control-border', dragKey === question.key && 'relative z-10 shadow-overlay motion-safe:scale-[1.01]', questionShift === 'up' && 'motion-safe:-translate-y-4', questionShift === 'down' && 'motion-safe:translate-y-4')}>
                  <div className={cn('flex items-start gap-2', question.key === addedQuestionKey && CREATOR_ENTER)}>
                    <span draggable aria-hidden="true" onDragStart={() => setDragKey(question.key)} onDragEnd={() => { setDragKey(null); setDragOverKey(null); }} className="mt-1 hidden cursor-grab text-n400 sm:block"><GripIcon className="size-4" /></span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start gap-1 text-body font-bold text-ink">
                        <span>{questionIndex + 1}.</span>
                        <InlineLabelInput value={question.label} ariaLabel={`Label pertanyaan ${questionIndex + 1}`} placeholder="Tulis pertanyaan" required={question.required} onChange={(value) => updateQuestion(question.key, { label: value })} />
                        {!questionImage && isSelected && (
                          <span className="ms-auto shrink-0" onClick={(event) => event.stopPropagation()}>
                            <SurveyImageEditor surveyId={id} image={undefined} ownerType="question" ownerKey={question.code} label={question.label || 'Gambar pertanyaan'} onBeforeUpload={persist} onServerChange={syncServerUpdatedAt} compactTrigger />
                          </span>
                        )}
                      </div>
                      <div className={cn('grid', dragKey ? '[grid-template-rows:0fr]' : '[grid-template-rows:1fr]', 'motion-safe:transition-[grid-template-rows] motion-safe:duration-200 motion-safe:ease-out')}>
                        <div className="min-h-0 overflow-hidden">
                        <div className="mb-3 mt-1"><RichTextEditor value={question.hint} ariaLabel={`Petunjuk pertanyaan ${questionIndex + 1}`} placeholder="Tambahkan petunjuk untuk responden (opsional)" onChange={(value) => updateQuestion(question.key, { hint: value })} textClassName="text-caption text-ink-muted md:text-caption" /></div>
                        {importReview && imported && (!!imported.notes.length || imported.needsScoreCheck) && (
                          <ImportedQuestionNotes
                            notes={imported.notes} source={sourceLocation ?? ''} needsScoreCheck={imported.needsScoreCheck} busy={importReviewBusy}
                            checkError={importActionError?.change.action === 'check_score' && importActionError.change.questionCode === question.code
                              ? importActionError.message : undefined}
                            onOpenScore={() => openImportScore(question.key)}
                            onCheck={() => void updateImportReview({ versionId: importReview.versionId, questionCode: question.code, action: 'check_score' }, editorRef.current?.querySelector(`[aria-label="Label pertanyaan ${questionIndex + 1}"]`) ?? null)}
                            onDismiss={(trigger) => {
                              setImportActionError(null);
                              setNotesToDelete({
                                change: { versionId: importReview.versionId, questionCode: question.code, action: 'dismiss_question' },
                                count: imported.notes.length,
                                trigger, fallback: editorRef.current?.querySelector(`[aria-label="Label pertanyaan ${questionIndex + 1}"]`) ?? null,
                              });
                            }}
                          />
                        )}
                        {isSelected && sourceLocation && !imported?.notes.length && !imported?.needsScoreCheck && (
                          <p className="mb-3 text-caption text-ink-muted">Sumber impor: {sourceLocation}</p>
                        )}
                        {questionImage && (
                          <div className="mb-3">
                            <SurveyImageEditor surveyId={id} image={questionImage} ownerType="question" ownerKey={question.code} label={question.label || 'Gambar pertanyaan'} locked={imageLocked(questionImage)} onBeforeUpload={persist} onServerChange={syncServerUpdatedAt} />
                          </div>
                        )}
                        {question.type === 'short_text' ? <Textarea disabled aria-label={`Jawaban pertanyaan ${questionIndex + 1}`} placeholder="Tulis jawaban singkat…" className="min-h-24" /> : (
                          <QuestionChoiceOptions type={question.type} name={`edit-${question.key}`} interactive={false} options={question.options.map((option) => ({ id: option.key, label: option.label, value: option.value }))} renderOptionLabel={question.type === 'single_choice' ? (option, optionIndex) => (
                            <InlineOptionInput value={option.label} align={QUESTION_TYPE_CONFIG[question.type].optionAlign} ariaLabel={`Label opsi ${optionIndex + 1} pertanyaan ${questionIndex + 1}`} onChange={(value) => updateOption(question.key, option.id, { label: value })} />
                          ) : undefined} renderOptionSuffix={question.type === 'single_choice' ? ((option, optionIndex) => isSelected ? (
                            <OptionEditControls
                              questionIndex={questionIndex}
                              optionIndex={optionIndex}
                              optionKey={option.id}
                              direction="vertical"
                              canDelete={question.options.length > 2}
                              canMoveUp={optionIndex > 0}
                              canMoveDown={optionIndex < question.options.length - 1}
                              onMoveUp={() => moveOption(question.key, optionIndex, -1)}
                              onMoveDown={() => moveOption(question.key, optionIndex, 1)}
                              onDelete={() => deleteOption(question.key, option.id)}
                            />
                          ) : null) : undefined} />
                        )}
                        {isSelected && question.type === 'likert' && (
                          <ScaleRangeEditor
                            question={question}
                            questionIndex={questionIndex}
                            onRangeChange={(start, end) => changeScaleRange(question, start, end)}
                            onEndpointLabelChange={(end, value) => changeScaleEndpointLabel(question, end, value)}
                            onNormalize={(direction) => normalizeScale(question, direction)}
                          />
                        )}
                        {isSelected && question.type === 'single_choice' && <div className="mt-2"><CreatorButton variant="ghost" className="min-h-10 px-3" data-add-option={question.key} onClick={() => mutate((current) => ({ ...current, questions: current.questions.map((item) => item.key === question.key ? { ...item, options: withPositionalValues([...item.options, { key: nextKey('o'), label: `Opsi ${item.options.length + 1}`, value: 0 }]) } : item) }))}><PlusIcon className="size-4" /> Tambah opsi</CreatorButton></div>}
                        {isSelected && (
                          <div className="mt-4 border-t border-n200 pt-4" onClick={(event) => event.stopPropagation()}>
                            <div className="grid gap-3 sm:grid-cols-3">
                              <label className="flex flex-col gap-1 text-caption text-n600"><span className="font-bold">Tipe jawaban</span>
                                <Select value={question.type} onValueChange={(value) => changeQuestionType(question, value as QuestionType)}>
                                  <SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{TYPE_OPTIONS.map((type) => <SelectItem key={type.value} value={type.value}>{type.label}</SelectItem>)}</SelectContent>
                                </Select>
                              </label>
                              <label className="flex flex-col gap-1 text-caption text-n600"><span className="font-bold">Bagian</span>
                                <Select value={question.section} onValueChange={(value) => updateQuestion(question.key, { section: value, section_key: stableSectionKey(draftRef.current, value) })}>
                                  <SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{sectionKeys.map((key, index) => <SelectItem key={key} value={key}>{sectionDisplayName(key) ? `Bagian ${index + 1} · ${sectionDisplayName(key)}` : `Bagian ${index + 1}`}</SelectItem>)}</SelectContent>
                                </Select>
                              </label>
                              <label className="flex flex-col gap-1 text-caption text-n600"><span className="font-bold">Dimensi <span className="font-normal text-ink-muted">(opsional)</span></span>
                                <Input value={question.dimension_code} placeholder="contoh: adopsi" onChange={(event) => updateQuestion(question.key, { dimension_code: event.target.value })} />
                                <span className="text-ink-muted">Tema yang diukur — dipakai saat analisis. Tidak terlihat responden.</span>
                              </label>
                            </div>
                            {question.type !== 'likert' && nonSequentialOptionValues(question) && (
                              <OptionSequenceNotice
                                values={nonSequentialOptionValues(question)!}
                                onReorder={() => mutate((current) => ({
                                  ...current,
                                  questions: current.questions.map((item) => item.key === question.key ? { ...item, options: withPositionalValues(item.options) } : item),
                                }))}
                              />
                            )}
                            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-n200 pt-3">
                              <div className="flex items-center gap-0.5">
                                <IconButton label="Naikkan pertanyaan" icon={UpIcon} disabled={questionIndex === 0} onClick={() => moveQuestion(question.key, -1)} />
                                <IconButton label="Turunkan pertanyaan" icon={DownIcon} disabled={questionIndex === draft.questions.length - 1} onClick={() => moveQuestion(question.key, 1)} />
                                <IconButton label="Duplikat pertanyaan" icon={CopyIcon} onClick={() => duplicateQuestion(question.key)} />
                                <IconButton label="Hapus pertanyaan" icon={TrashIcon} danger onClick={() => deleteQuestion(question.key)} />
                              </div>
                              <CreatorSwitch label="Wajib dijawab" checked={question.required} onChange={(required) => updateQuestion(question.key, { required })} />
                            </div>
                          </div>
                        )}
                        </div>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
            <div role="group" aria-label="Tambah pertanyaan" className="flex flex-wrap items-center justify-center gap-2 rounded-lg border border-dashed border-n200 bg-n50 p-3" onClick={(event) => event.stopPropagation()}>
              {TYPE_OPTIONS.map((type) => <CreatorButton key={type.value} variant="primary" className="min-h-10 px-3" onClick={() => addQuestion(section.key, type.value)}><PlusIcon className="size-4" /> {type.label}</CreatorButton>)}
            </div>
          </section>
        ))}
        {draft.questions.length === 0 ? (
          <div data-susun-empty className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-n200 bg-n50 p-6 text-center">
            <p className="text-body font-bold text-ink">Mulai dengan pertanyaan pertama</p>
            <div className="flex flex-wrap justify-center gap-2" onClick={(event) => event.stopPropagation()}>
              {TYPE_OPTIONS.map((type) => <CreatorButton key={type.value} variant="primary" className="min-h-10 px-3" onClick={() => addQuestion('Bagian 1', type.value)}><PlusIcon className="size-4" /> {type.label}</CreatorButton>)}
            </div>
          </div>
        ) : <div className="flex justify-center"><CreatorButton variant="secondary" onClick={addSection}><PlusIcon className="size-4" /> Tambah bagian</CreatorButton></div>}
      </div>

      <CreatorConfirmDialog
        open={notesToDelete !== null}
        title={notesToDelete?.change.action === 'dismiss_question' ? 'Hapus catatan pertanyaan?' : 'Hapus catatan impor?'}
        detail={notesToDelete?.change.action === 'dismiss_question'
          ? `${notesToDelete.count} catatan akan dihapus permanen. Pertanyaan dan tanda Cek skor tidak diubah.`
          : `Catatan dokumen dan ${notesToDelete?.count ?? 0} cuplikan akan dihapus permanen. Tinjau dulu isi yang masih diperlukan. Pertanyaan dan catatannya tidak diubah.`}
        confirmLabel={notesToDelete?.change.action === 'dismiss_question' ? 'Hapus catatan pertanyaan' : 'Hapus catatan impor'}
        busy={importReviewBusy}
        onClose={() => {
          notesReturnFocus.current = notesToDelete?.trigger ?? null;
          setImportActionError(null);
          setNotesToDelete(null);
        }}
        onConfirm={() => {
          if (!notesToDelete) return;
          void updateImportReview(notesToDelete.change, null).then((removed) => {
            if (!removed) return;
            notesReturnFocus.current = notesToDelete.fallback;
            setNotesToDelete(null);
          });
        }}
        onCloseAutoFocus={(event) => {
          const target = notesReturnFocus.current;
          notesReturnFocus.current = null;
          if (!target?.isConnected) return;
          event.preventDefault();
          target.focus();
        }}
      >
        <p role="alert" className={importActionError && importActionError.change.action !== 'check_score' ? 'text-body-sm text-destructive' : 'sr-only'}>
          {importActionError?.change.action !== 'check_score' && importActionError?.message}
        </p>
      </CreatorConfirmDialog>

      <CreatorConfirmDialog
        open={pendingConfirm !== null}
        title={pendingConfirm?.kind === 'question'
          ? `Hapus pertanyaan “${pendingConfirm.label}”?`
          : pendingConfirm?.kind === 'type'
            ? `Ganti ke ${QUESTION_TYPE_CONFIG[pendingConfirm.type].label.toLowerCase()}?`
            : pendingConfirm?.kind === 'scale'
              ? 'Sesuaikan skala ke rentang?'
              : `Hapus bagian “${pendingConfirm?.name ?? 'Bagian'}”?`}
        detail={pendingConfirm?.kind === 'question'
          ? 'Pertanyaan ini akan dihapus dari draf. Perubahan tersimpan otomatis.'
          : pendingConfirm?.kind === 'type'
            ? `${pendingConfirm.count} opsi jawaban akan dihapus dari draf. Perubahan tersimpan otomatis.`
            : pendingConfirm?.kind === 'scale'
              ? `${pendingConfirm.count} titik tengah akan dihapus. Skor disesuaikan ke rentang ${scaleDirectionLabel(pendingConfirm.direction).toLowerCase()}. Perubahan tersimpan otomatis.`
              : `${pendingConfirm?.count ?? 0} pertanyaan di bagian ini akan dihapus dari draf. Perubahan tersimpan otomatis.`}
        confirmLabel={pendingConfirm?.kind === 'question' ? 'Hapus pertanyaan' : pendingConfirm?.kind === 'type' ? `Ganti ke ${QUESTION_TYPE_CONFIG[pendingConfirm.type].label.toLowerCase()}` : pendingConfirm?.kind === 'scale' ? 'Sesuaikan ke rentang' : 'Hapus bagian'}
        onClose={() => setPendingConfirm(null)}
        onCloseAutoFocus={(event) => {
          const target = focusAfterConfirmRef.current;
          focusAfterConfirmRef.current = null;
          if (!target) return;
          const element = target === 'empty'
            ? document.querySelector<HTMLElement>('[data-susun-empty] button')
            : document.querySelector<HTMLElement>(`[data-question-key="${target}"] textarea[aria-label^="Label pertanyaan"]`);
          if (!element) return;
          event.preventDefault();
          element.focus();
        }}
        onConfirm={() => void confirmPendingAction()}
      />

    </Shell>
    </NavigationGuardProvider>
  );
}
