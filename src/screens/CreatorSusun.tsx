'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown } from 'runeicons-react/icons/ArrowDown';
import { ArrowUp } from 'runeicons-react/icons/ArrowUp';
import { Check } from 'runeicons-react/icons/Check';
import { Copy } from 'runeicons-react/icons/Copy';
import { Eye } from 'runeicons-react/icons/Eye';
import { GripVertical } from 'runeicons-react/icons/GripVertical';
import { Plus } from 'runeicons-react/icons/Plus';
import { Trash2 } from 'runeicons-react/icons/Trash2';
import { X } from 'runeicons-react/icons/X';
import { Shell } from '../components/Shell';
import { withIconClass } from '../components/rune-icon';
import { CreatorActionLink, CreatorBanner, CreatorButton, CreatorConfirmDialog, CreatorFormDialog } from './creator-ui';
import { MissingSurvey, SurveyNav } from './CreatorCore';
import { Button } from '../components/ui/button';
import { Checkbox } from '../components/ui/checkbox';
import { DialogFooter } from '../components/ui/dialog';
import { Input } from '../components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { Textarea } from '../components/ui/textarea';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '../components/ui/tooltip';
import { useToast } from '../components/Toast';
import { QuestionChoiceOptions, QuestionHint, RequiredMark, SurveySectionHeader, groupQuestionsBySection, sectionDisplayName } from '../components/survey-render';
import { editorVersionFor, findSurvey, optionsFor, questionsFor, publishedVersionFor } from '../lib/fixtures/surveys';
import { ROUTES } from '../lib/routes';
import { ApiError, previewSurveyChange, type SurveyPayload } from '../lib/api';
import { archiveSurvey, canManageAs, closeVersion, duplicateVersion, publishVersion, saveDraftWithDetail, useStore } from '../lib/store';
import { absoluteRespondentUrl, rememberPublicLinkToken } from '../lib/public-link-token';
import { applyGeneratedQuestionCodes, generatedQuestionCodeMap } from '../lib/editor-sync';
import { createSerialSaver } from '../lib/serial-saver';
import { cn } from '../lib/utils';
import type { QuestionType, SurveyVersion } from '../lib/types';

const EyeIcon = withIconClass(Eye);
const PlusIcon = withIconClass(Plus);
const CopyIcon = withIconClass(Copy);
const TrashIcon = withIconClass(Trash2);
const UpIcon = withIconClass(ArrowUp);
const DownIcon = withIconClass(ArrowDown);
const GripIcon = withIconClass(GripVertical);
const XIcon = withIconClass(X);
const CheckIcon = withIconClass(Check);

const QUESTION_TYPE_CONFIG = {
  likert: {
    label: 'Skala',
    choice: true,
    optionAlign: 'center',
    defaultOptions: ['Sangat tidak setuju', 'Tidak setuju', 'Netral', 'Setuju', 'Sangat setuju'],
  },
  single_choice: {
    label: 'Pilihan',
    choice: true,
    optionAlign: 'left',
    defaultOptions: ['Opsi 1', 'Opsi 2'],
  },
  short_text: {
    label: 'Isian',
    choice: false,
    optionAlign: 'left',
    defaultOptions: [],
  },
} as const satisfies Record<QuestionType, { label: string; choice: boolean; optionAlign: 'center' | 'left'; defaultOptions: readonly string[] }>;

const TYPE_OPTIONS: Array<{ value: QuestionType; label: string }> = (Object.keys(QUESTION_TYPE_CONFIG) as QuestionType[])
  .map((value) => ({ value, label: QUESTION_TYPE_CONFIG[value].label }));

interface EditOption { key: string; label: string; value: number | null }
interface EditQuestion {
  key: string;
  code: string;
  type: QuestionType;
  required: boolean;
  section: string;
  label: string;
  hint: string;
  dimension_code: string;
  direction: string | null;
  options: EditOption[];
}
interface EditDraft { title: string; purpose: string; object_label: string; instructions: string; questions: EditQuestion[] }
type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict';

type PendingConfirm =
  | { kind: 'question'; key: string; label: string }
  | { kind: 'section'; key: string; name: string; count: number }
  | { kind: 'close' }
  | { kind: 'archive' };

type VersionChipVersion = Pick<SurveyVersion, 'id' | 'number' | 'status'>;

export function versionChipsFor(published: VersionChipVersion | null | undefined, editor: VersionChipVersion | null | undefined): string[] {
  const chips: string[] = [];
  if (published?.status === 'published') chips.push(`Terbit v${published.number}`);
  if (editor?.status === 'draft' && editor.id !== published?.id) chips.push(`Draf v${editor.number}`);
  return chips;
}

let keySequence = 0;
function nextKey(prefix: string) {
  keySequence += 1;
  return `${prefix}-${Date.now().toString(36)}-${keySequence}`;
}

function loadDraft(surveyId: string): EditDraft {
  const survey = findSurvey(surveyId);
  const version = editorVersionFor(surveyId);
  return {
    title: survey?.title ?? '',
    purpose: survey?.purpose ?? '',
    object_label: survey?.object_label ?? '',
    instructions: survey?.instructions ?? '',
    questions: version ? questionsFor(version.id).map((question) => ({
      key: `q-${question.id}`,
      code: question.code,
      type: question.type,
      required: question.required,
      section: question.section,
      label: question.label,
      hint: question.hint ?? '',
      dimension_code: question.dimension_code ?? '',
      direction: question.direction ?? null,
      options: optionsFor(question.id).map((option) => ({ key: `o-${option.id}`, label: option.label, value: option.value })),
    })) : [],
  };
}

export function payloadFor(draft: EditDraft, baseUpdatedAt: string | null): SurveyPayload {
  return {
    title: draft.title,
    purpose: draft.purpose,
    object_label: draft.object_label,
    instructions: draft.instructions,
    base_updated_at: baseUpdatedAt,
    questions: draft.questions.map((question) => ({
      code: question.code,
      type: question.type,
      required: question.required,
      section: question.section || 'Bagian 1',
      label: question.label,
      hint: question.hint.trim() || null,
      group_code: null,
      dimension_code: question.dimension_code.trim() || null,
      direction: question.direction,
      options: QUESTION_TYPE_CONFIG[question.type].choice ? question.options.map((option) => ({ label: option.label, value: option.value ?? 0 })) : [],
    })),
  };
}

function draftProblems(draft: EditDraft): string[] {
  const problems: string[] = [];
  if (!draft.title.trim()) problems.push('Judul survei wajib diisi.');
  if (!draft.purpose.trim()) problems.push('Tujuan survei wajib diisi.');
  if (draft.questions.length === 0) problems.push('Minimal satu pertanyaan diperlukan.');
  draft.questions.forEach((question, index) => {
    const item = `Pertanyaan ${index + 1}`;
    if (!question.label.trim()) problems.push(`${item}: label wajib diisi.`);
    if (QUESTION_TYPE_CONFIG[question.type].choice) {
      if (question.options.length < 2) problems.push(`${item}: minimal dua opsi.`);
      question.options.forEach((option) => { if (!option.label.trim()) problems.push(`${item}: semua label opsi wajib diisi.`); });
    }
  });
  return problems;
}

function defaultQuestion(section: string, type: QuestionType): EditQuestion {
  const config = QUESTION_TYPE_CONFIG[type];
  return {
    key: nextKey('q'), code: '', type, required: true, section, label: '', hint: '', dimension_code: '', direction: null,
    options: config.defaultOptions.map((label, index) => ({ key: nextKey('o'), label, value: index + 1 })),
  };
}

function moveItem<T>(items: T[], from: number, to: number): T[] {
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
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

function InlineInput({ value, onChange, placeholder, className, ariaLabel, multiline = false }: {
  value: string; onChange: (value: string) => void; placeholder: string; className?: string; ariaLabel: string; multiline?: boolean;
}) {
  const ref = useAutoHeightTextarea(value, multiline);
  const cls = cn('h-auto w-full min-w-0 border-0 bg-transparent p-0 text-inherit shadow-none outline-none placeholder:text-n400', className);
  return multiline
    ? <Textarea ref={ref} value={value} aria-label={ariaLabel} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} className={cn(cls, 'min-h-0 resize-none overflow-hidden [field-sizing:content]')} rows={1} />
    : <Input value={value} aria-label={ariaLabel} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} className={cls} />;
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
      aria-label={ariaLabel}
      onClick={(event) => event.stopPropagation()}
      onChange={(event) => onChange(event.target.value)}
      className={cn('block h-auto min-h-0 w-full min-w-0 resize-none overflow-hidden border-0 bg-transparent p-0 text-inherit shadow-none outline-none [field-sizing:content] [font-size:inherit] [line-height:inherit] focus-visible:ring-[3px] focus-visible:ring-ring/50', align === 'center' ? 'text-center' : 'text-left')}
    />
  );
}

function IconButton({ label, icon: Icon, onClick, disabled, danger = false }: { label: string; icon: typeof PlusIcon; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className={cn('grid size-11 place-items-center rounded-md text-n600 hover:bg-n100 disabled:opacity-35', danger && 'text-danger hover:bg-danger-soft')}>
          <Icon className="size-4" />
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function PreviewCanvas({ draft }: { draft: EditDraft }) {
  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-5">
      <section className="rounded-lg border border-n200 bg-n0 p-5 sm:p-6">
        <h1 className="text-h1 font-bold text-ink">{draft.title || 'Tanpa judul'}</h1>
        {draft.purpose && <p className="mt-3 text-body text-ink">{draft.purpose}</p>}
        {draft.instructions && <p className="mt-3 text-body-sm text-ink-muted">{draft.instructions}</p>}
      </section>
      {groupQuestionsBySection(draft.questions).map((section, sectionIndex) => (
        <section key={section.key} className="flex flex-col gap-4">
          <SurveySectionHeader index={sectionIndex + 1} name={section.name} />
          {section.questions.map((question) => {
            const order = draft.questions.indexOf(question) + 1;
            return (
              <fieldset key={question.key} className="rounded-lg border border-n200 bg-n0 p-4 sm:p-5">
                <legend className="max-w-full text-body font-bold text-ink">{order}. {question.label || 'Pertanyaan tanpa label'}{question.required && <>{'\u00a0'}<RequiredMark /></>}</legend>
                <QuestionHint hint={question.hint} className="mb-3" />
                {question.type === 'short_text' ? <Textarea disabled aria-label={`Jawaban pertanyaan ${order}`} placeholder="Tulis jawaban singkat…" className="min-h-24" /> : (
                  <QuestionChoiceOptions type={question.type} name={`preview-${question.key}`} interactive={false} options={question.options.map((option, index) => ({ id: `${index}`, label: option.label, value: option.value }))} />
                )}
              </fieldset>
            );
          })}
        </section>
      ))}
    </div>
  );
}

export function SusunPage({ id }: { id: string }) {
  const { revision, session } = useStore();
  void revision;
  const notify = useToast();
  const survey = findSurvey(id);
  const canManage = canManageAs(session, survey);
  const [draft, setDraft] = useState<EditDraft>(() => loadDraft(id));
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [publishInfo, setPublishInfo] = useState<{ errors: string[]; affected: number; changed: boolean } | null>(null);
  const [publishToken, setPublishToken] = useState<string | null>(null);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [dragSectionKey, setDragSectionKey] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const draftRef = useRef(draft);
  const baseUpdatedAtRef = useRef<string | null>(survey?.updated_at ?? null);
  draftRef.current = draft;
  const setDraftSynced = useCallback((recipe: (current: EditDraft) => EditDraft) => {
    const next = recipe(draftRef.current);
    draftRef.current = next;
    setDraft(next);
  }, []);

  const saver = useMemo(() => createSerialSaver<EditDraft>(async (snapshot) => {
    const payload = payloadFor(snapshot, baseUpdatedAtRef.current);
    const { detail } = await saveDraftWithDetail(id, payload);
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
  }), [id, setDraftSynced]);

  const mutate = (recipe: (current: EditDraft) => EditDraft) => {
    saver.markDirty();
    setDraftSynced(recipe);
    setSaveState('dirty');
    setSaveMessage(null);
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

  const persist = useCallback(async (): Promise<boolean> => {
    setSaveState('saving');
    try {
      await saver.flush(() => draftRef.current);
      if (saver.hasUnsaved()) return false;
      baseUpdatedAtRef.current = findSurvey(id)?.updated_at ?? baseUpdatedAtRef.current;
      setSaveState('saved');
      setSaveMessage(null);
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setSaveState('conflict');
        setSaveMessage(error.message);
      } else {
        setSaveState('error');
        setSaveMessage(error instanceof Error ? error.message : 'Draf gagal disimpan.');
      }
      return false;
    }
  }, [id, saver]);

  useEffect(() => {
    if (!canManage || saveState !== 'dirty') return;
    const timer = window.setTimeout(() => void persist(), 1500);
    return () => window.clearTimeout(timer);
  }, [draft, saveState, canManage, persist]);

  async function openPublish() {
    setPublishOpen(true);
    setAcknowledged(false);
    setPublishToken(null);
    const errors = draftProblems(draft);
    try {
      const preview = await previewSurveyChange(id, payloadFor(draft, baseUpdatedAtRef.current));
      setPublishInfo({ errors, affected: preview.instrumentChange.affectedResponses, changed: preview.instrumentChange.changed });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setPublishInfo({ errors: [error.message], affected: 0, changed: false });
        return;
      }
      const details = error instanceof ApiError ? error.details as { errors?: unknown[] } | undefined : undefined;
      const serverErrors = Array.isArray(details?.errors) ? details.errors.map(String) : [];
      const fallback = error instanceof Error ? error.message : 'Pratinjau penerbitan gagal dimuat.';
      setPublishInfo({ errors: [...errors, ...serverErrors, ...(serverErrors.length ? [] : [fallback])], affected: 0, changed: false });
    }
  }

  async function doPublish() {
    const saved = await persist();
    if (!saved) {
      notify('Simpan draf terlebih dahulu sebelum menerbitkan.', 'danger');
      return;
    }
    setPublishing(true);
    try {
      const token = await publishVersion(id);
      baseUpdatedAtRef.current = findSurvey(id)?.updated_at ?? baseUpdatedAtRef.current;
      if (token) rememberPublicLinkToken(id, token);
      setPublishToken(token ?? '');
      notify('Versi baru berhasil diterbitkan.');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Versi gagal diterbitkan.', 'danger');
    } finally {
      setPublishing(false);
    }
  }

  if (!survey || !canManage) return <Shell kind="creator" title="Susun survei" hideHeading><MissingSurvey /></Shell>;

  const problems = draftProblems(draft);
  const published = publishedVersionFor(id);
  const sections = groupQuestionsBySection(draft.questions);
  const sectionKeys = sections.map((section) => section.key);
  const versionChips = versionChipsFor(published, editorVersionFor(id));
  const saveText = saveState === 'saving' ? 'Menyimpan…' : saveState === 'dirty' ? 'Belum disimpan' : saveState === 'conflict' ? 'Konflik' : saveState === 'error' ? 'Gagal menyimpan' : 'Tersimpan';
  const saveDotClass = saveState === 'saving' || saveState === 'dirty' ? 'bg-action-subtle' : saveState === 'conflict' || saveState === 'error' ? 'bg-danger' : 'bg-success';

  function renameSection(oldKey: string, name: string) {
    mutate((current) => ({ ...current, questions: current.questions.map((question) => question.section === oldKey ? { ...question, section: name } : question) }));
  }
  function moveQuestion(key: string, delta: -1 | 1) {
    mutate((current) => {
      const index = current.questions.findIndex((question) => question.key === key);
      const target = index + delta;
      if (index < 0 || target < 0 || target >= current.questions.length) return current;
      const questions = moveItem(current.questions, index, target);
      const neighbor = questions[target + delta] ?? questions[target - delta];
      if (neighbor) questions[target] = { ...questions[target], section: neighbor.section };
      return { ...current, questions };
    });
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
    mutate((current) => {
      const index = current.questions.findIndex((question) => question.key === key);
      const source = current.questions[index];
      if (!source) return current;
      const copy = { ...source, key: nextKey('q'), code: '', options: source.options.map((option) => ({ ...option, key: nextKey('o') })) };
      const questions = [...current.questions];
      questions.splice(index + 1, 0, copy);
      return { ...current, questions };
    });
  }
  function deleteQuestion(key: string) {
    const question = draft.questions.find((item) => item.key === key);
    setPendingConfirm({ kind: 'question', key, label: question?.label.trim() || 'Pertanyaan tanpa label' });
  }
  function addQuestion(sectionKey: string, type: QuestionType) {
    const question = defaultQuestion(sectionKey, type);
    mutate((current) => {
      const index = current.questions.map((item) => item.section).lastIndexOf(sectionKey);
      const questions = [...current.questions];
      questions.splice(index + 1, 0, question);
      return { ...current, questions };
    });
    setSelectedKey(question.key);
  }
  function addSection() {
    const question = defaultQuestion(`Bagian ${sections.length + 1}`, 'likert');
    mutate((current) => ({ ...current, questions: [...current.questions, question] }));
    setSelectedKey(question.key);
  }
  function deleteSection(key: string) {
    const section = sections.find((item) => item.key === key);
    setPendingConfirm({ kind: 'section', key, name: section?.name ?? 'Bagian', count: section?.questions.length ?? 0 });
  }

  async function confirmPendingAction() {
    if (!pendingConfirm) return;
    if (pendingConfirm.kind === 'question') {
      const { key } = pendingConfirm;
      mutate((current) => ({ ...current, questions: current.questions.filter((question) => question.key !== key) }));
      if (selectedKey === key) setSelectedKey(null);
      setPendingConfirm(null);
      return;
    }
    if (pendingConfirm.kind === 'section') {
      const { key } = pendingConfirm;
      mutate((current) => ({ ...current, questions: current.questions.filter((question) => question.section !== key) }));
      if (selectedKey && draft.questions.find((question) => question.key === selectedKey)?.section === key) setSelectedKey(null);
      setPendingConfirm(null);
      return;
    }
    setConfirmBusy(true);
    try {
      if (pendingConfirm.kind === 'close') {
        await closeVersion(id);
        notify('Survei berhasil ditutup.');
      } else {
        await archiveSurvey(id);
        notify('Survei berhasil diarsipkan.');
      }
      setPendingConfirm(null);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Aksi survei gagal dijalankan.', 'danger');
    } finally {
      setConfirmBusy(false);
    }
  }

  return (
    <Shell kind="creator" title="Susun survei" hideHeading>
      <div className="sticky top-14 z-20 -mx-4 border-b border-n200 bg-canvas px-4 py-2 lg:-mx-6 lg:px-6">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2">
          <CreatorActionLink to={ROUTES.creator} variant="ghost" className="px-2">← Survei</CreatorActionLink>
          <Input value={draft.title} aria-label="Judul survei" onChange={(event) => mutate((current) => ({ ...current, title: event.target.value }))} className="h-10 min-w-44 flex-1 border-transparent bg-transparent text-body font-bold shadow-none focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:max-w-sm md:text-body" />
          <div className="flex items-center gap-1">{versionChips.map((chip) => <span key={chip} className="rounded-full border border-n200 bg-n100 px-2 py-1 text-caption font-bold text-n700">{chip}</span>)}</div>
          <div role="status" aria-live="polite" className="flex min-w-24 items-center gap-1.5 whitespace-nowrap text-caption text-ink-muted"><span aria-hidden="true" className={cn('size-2 rounded-full', saveDotClass)} />{saveText}</div>
          <Tooltip><TooltipTrigger asChild><Button variant="outline" size="icon" className="size-11" aria-label="Pratinjau tampilan responden" onClick={() => setPreviewOpen(true)}><EyeIcon className="size-4" /></Button></TooltipTrigger><TooltipContent>Pratinjau responden</TooltipContent></Tooltip>
          <CreatorButton onClick={() => void openPublish()}>{published ? 'Terbitkan perubahan' : 'Terbitkan'}</CreatorButton>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="outline" aria-label="Menu survei">⋯</Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => { window.location.href = ROUTES.creatorSettings(id); }}>Pengaturan</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => { window.location.href = ROUTES.creatorHistory(id); }}>Riwayat versi</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void duplicateVersion(id).then((next) => { window.location.href = ROUTES.creatorSusun(next); })}>Duplikat survei</DropdownMenuItem>
              {survey.status === 'published' && <DropdownMenuItem onSelect={() => setPendingConfirm({ kind: 'close' })}>Tutup survei</DropdownMenuItem>}
              {survey.status !== 'archived' && <DropdownMenuItem onSelect={() => setPendingConfirm({ kind: 'archive' })}>Arsipkan</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {saveMessage && <div className="mt-4"><CreatorBanner tone={saveState === 'conflict' ? 'warning' : 'danger'} title={saveState === 'conflict' ? 'Perubahan belum disimpan' : 'Penyimpanan gagal'}>{saveMessage} {saveState === 'conflict' && 'Muat ulang halaman untuk melihat versi terbaru.'}</CreatorBanner></div>}
      <SurveyNav id={id} />

      <main className="mx-auto flex w-full max-w-[720px] flex-col gap-5 pb-6">
        <section className="rounded-lg border border-n200 bg-n0 p-5 sm:p-6">
          <InlineInput value={draft.title} ariaLabel="Judul survei" placeholder="Judul survei" multiline onChange={(value) => mutate((current) => ({ ...current, title: value }))} className="text-h1 font-bold text-ink md:text-h1" />
          <InlineInput value={draft.purpose} ariaLabel="Tujuan survei" placeholder="Tujuan survei" multiline onChange={(value) => mutate((current) => ({ ...current, purpose: value }))} className="mt-3 text-body text-ink md:text-body" />
          <InlineInput value={draft.instructions} ariaLabel="Petunjuk pengisian" placeholder="Petunjuk pengisian" multiline onChange={(value) => mutate((current) => ({ ...current, instructions: value }))} className="mt-3 text-body-sm text-ink-muted md:text-body-sm" />
        </section>

        {sections.map((section, sectionIndex) => (
          <section key={section.key} aria-label={`Bagian ${sectionIndex + 1}`} className="flex flex-col gap-4" onDragOver={(event) => { if (dragSectionKey) event.preventDefault(); }} onDrop={() => { if (dragSectionKey) moveSectionTo(dragSectionKey, sectionIndex); setDragSectionKey(null); }}>
            <div className="flex items-center gap-1">
              <span draggable aria-label={`Seret bagian ${sectionIndex + 1}`} onDragStart={() => setDragSectionKey(section.key)} onDragEnd={() => setDragSectionKey(null)} className="hidden cursor-grab text-n400 sm:block"><GripIcon className="size-4" /></span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 border-b-2 border-ink px-1 pb-2">
                  <span className="shrink-0 text-caption font-bold uppercase tracking-wide text-action">Bagian {sectionIndex + 1}</span>
                  <InlineInput value={sectionDisplayName(section.key)} ariaLabel={`Nama bagian ${sectionIndex + 1}`} placeholder="Nama bagian" multiline onChange={(value) => renameSection(section.key, value)} className="min-w-0 flex-1 text-h3 font-bold text-ink md:text-h3" />
                  <span className="hidden shrink-0 text-caption text-ink-muted sm:inline">{section.questions.length} pertanyaan</span>
                  <IconButton label="Naikkan bagian" icon={UpIcon} disabled={sectionIndex === 0} onClick={() => moveSection(section.key, -1)} />
                  <IconButton label="Turunkan bagian" icon={DownIcon} disabled={sectionIndex === sections.length - 1} onClick={() => moveSection(section.key, 1)} />
                  <IconButton label="Hapus bagian" icon={TrashIcon} danger onClick={() => deleteSection(section.key)} />
                </div>
              </div>
            </div>

            {section.questions.map((question) => {
              const questionIndex = draft.questions.findIndex((item) => item.key === question.key);
              const isSelected = selectedKey === question.key;
              return (
                <article key={question.key} onClick={() => setSelectedKey(question.key)} onDragOver={(event) => { if (dragKey) event.preventDefault(); }} onDrop={() => {
                  if (!dragKey || dragKey === question.key) return;
                  mutate((current) => {
                    const from = current.questions.findIndex((item) => item.key === dragKey);
                    const to = current.questions.findIndex((item) => item.key === question.key);
                    if (from < 0 || to < 0) return current;
                    const questions = moveItem(current.questions, from, to);
                    questions[to] = { ...questions[to], section: question.section };
                    return { ...current, questions };
                  });
                  setDragKey(null);
                }} className={cn('rounded-lg border bg-n0 p-4 transition sm:p-5', isSelected ? 'border-action ring-2 ring-action/20' : 'border-n200 hover:border-control-border')}>
                  <div className="flex items-start gap-2">
                    <span draggable aria-label={`Seret pertanyaan ${questionIndex + 1}`} onDragStart={() => setDragKey(question.key)} onDragEnd={() => setDragKey(null)} className="mt-1 hidden cursor-grab text-n400 sm:block"><GripIcon className="size-4" /></span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start gap-1 text-body font-bold text-ink">
                        <span>{questionIndex + 1}.</span>
                        <InlineLabelInput value={question.label} ariaLabel={`Label pertanyaan ${questionIndex + 1}`} placeholder="Tulis pertanyaan" required={question.required} onChange={(value) => updateQuestion(question.key, { label: value })} />
                      </div>
                      <InlineInput value={question.hint} ariaLabel={`Petunjuk pertanyaan ${questionIndex + 1}`} placeholder="Tambahkan petunjuk untuk responden (opsional)" multiline onChange={(value) => updateQuestion(question.key, { hint: value })} className="mb-3 mt-1 text-caption text-ink-muted md:text-caption" />
                      {question.type === 'short_text' ? <Textarea disabled aria-label={`Jawaban pertanyaan ${questionIndex + 1}`} placeholder="Tulis jawaban singkat…" className="min-h-24" /> : (
                        <QuestionChoiceOptions type={question.type} name={`edit-${question.key}`} interactive={false} options={question.options.map((option) => ({ id: option.key, label: option.label, value: option.value }))} renderOptionLabel={(option) => (
                          <InlineOptionInput value={option.label} align={QUESTION_TYPE_CONFIG[question.type].optionAlign} ariaLabel={`Label opsi pertanyaan ${questionIndex + 1}`} onChange={(value) => updateOption(question.key, option.id, { label: value })} />
                        )} renderOptionSuffix={(option) => isSelected && question.options.length > 2 ? (
                          <button type="button" aria-label="Hapus opsi" className="rounded p-1 text-n400 hover:text-danger" onClick={(event) => { event.stopPropagation(); mutate((current) => ({ ...current, questions: current.questions.map((item) => item.key === question.key ? { ...item, options: item.options.filter((candidate) => candidate.key !== option.id) } : item) })); }}><XIcon className="size-3.5" /></button>
                        ) : null} />
                      )}
                      {isSelected && question.type !== 'short_text' && <div className="mt-2"><CreatorButton variant="ghost" className="min-h-10 px-3" onClick={() => mutate((current) => ({ ...current, questions: current.questions.map((item) => item.key === question.key ? { ...item, options: [...item.options, { key: nextKey('o'), label: `Opsi ${item.options.length + 1}`, value: item.options.length + 1 }] } : item) }))}><PlusIcon className="size-4" /> Tambah opsi</CreatorButton></div>}
                      {isSelected && (
                        <div className="mt-4 border-t border-n200 pt-4" onClick={(event) => event.stopPropagation()}>
                          <div className="grid gap-3 sm:grid-cols-3">
                            <label className="flex flex-col gap-1 text-caption font-bold text-n600">Tipe jawaban
                              <Select value={question.type} onValueChange={(value) => { const type = value as QuestionType; updateQuestion(question.key, { type, options: QUESTION_TYPE_CONFIG[type].choice ? (question.options.length ? question.options : defaultQuestion(question.section, type).options) : [] }); }}>
                                <SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{TYPE_OPTIONS.map((type) => <SelectItem key={type.value} value={type.value}>{type.label}</SelectItem>)}</SelectContent>
                              </Select>
                            </label>
                            <label className="flex flex-col gap-1 text-caption font-bold text-n600">Bagian
                              <Select value={question.section} onValueChange={(value) => updateQuestion(question.key, { section: value })}>
                                <SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{sectionKeys.map((key, index) => <SelectItem key={key} value={key}>Bagian {index + 1} · {sectionDisplayName(key)}</SelectItem>)}</SelectContent>
                              </Select>
                            </label>
                            <label className="flex flex-col gap-1 text-caption font-bold text-n600">Dimensi <span className="font-normal text-ink-muted">opsional</span>
                              <Input value={question.dimension_code} placeholder="contoh: adopsi" onChange={(event) => updateQuestion(question.key, { dimension_code: event.target.value })} />
                              <span className="font-normal text-ink-muted">Tema yang diukur — dipakai saat analisis. Tidak terlihat responden.</span>
                            </label>
                          </div>
                          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-n200 pt-3">
                            <div className="flex items-center gap-0.5">
                              <IconButton label="Naikkan pertanyaan" icon={UpIcon} disabled={questionIndex === 0} onClick={() => moveQuestion(question.key, -1)} />
                              <IconButton label="Turunkan pertanyaan" icon={DownIcon} disabled={questionIndex === draft.questions.length - 1} onClick={() => moveQuestion(question.key, 1)} />
                              <IconButton label="Duplikat pertanyaan" icon={CopyIcon} onClick={() => duplicateQuestion(question.key)} />
                              <IconButton label="Hapus pertanyaan" icon={TrashIcon} danger onClick={() => deleteQuestion(question.key)} />
                            </div>
                            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-body-sm text-ink"><input type="checkbox" checked={question.required} onChange={(event) => updateQuestion(question.key, { required: event.target.checked })} className="peer sr-only" /><span className="relative h-6 w-11 rounded-full bg-n200 transition peer-checked:bg-action peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring/50 after:absolute after:left-1 after:top-1 after:size-4 after:rounded-full after:bg-white after:transition peer-checked:after:translate-x-5" />Wajib dijawab</label>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-n200 bg-n50 p-3">
              <span className="text-body-sm font-bold text-ink-muted">Tambah pertanyaan:</span>
              {TYPE_OPTIONS.map((type) => <CreatorButton key={type.value} variant="ghost" className="min-h-10 px-3" onClick={() => addQuestion(section.key, type.value)}><PlusIcon className="size-4" /> {type.label}</CreatorButton>)}
            </div>
          </section>
        ))}
        <div className="flex justify-center"><CreatorButton variant="secondary" onClick={addSection}><PlusIcon className="size-4" /> Tambah bagian</CreatorButton></div>
      </main>

      <CreatorConfirmDialog
        open={pendingConfirm !== null}
        title={pendingConfirm?.kind === 'question'
          ? `Hapus pertanyaan “${pendingConfirm.label}”?`
          : pendingConfirm?.kind === 'section'
            ? `Hapus bagian “${pendingConfirm.name}”?`
            : pendingConfirm?.kind === 'close'
              ? 'Tutup survei ini?'
              : 'Arsipkan survei ini?'}
        detail={pendingConfirm?.kind === 'question'
          ? 'Pertanyaan ini akan dihapus dari draf. Perubahan tersimpan otomatis.'
          : pendingConfirm?.kind === 'section'
            ? `${pendingConfirm.count} pertanyaan di bagian ini akan dihapus dari draf. Perubahan tersimpan otomatis.`
            : pendingConfirm?.kind === 'close'
              ? 'Responden tidak dapat lagi mengirim jawaban ke versi aktif. Versi yang sudah ditutup tidak dapat dibuka kembali.'
              : 'Survei disembunyikan dari daftar bawaan dan semua tautan publiknya ditutup. Riwayat, respons, dan versi tetap tersimpan.'}
        confirmLabel={pendingConfirm?.kind === 'question'
          ? 'Hapus pertanyaan'
          : pendingConfirm?.kind === 'section'
            ? 'Hapus bagian'
            : pendingConfirm?.kind === 'close'
              ? 'Tutup survei'
              : 'Arsipkan survei'}
        busy={confirmBusy}
        onClose={() => setPendingConfirm(null)}
        onConfirm={() => void confirmPendingAction()}
      />

      <CreatorFormDialog open={previewOpen} title="Pratinjau responden" description="Tampilan ini memakai struktur yang sama dengan formulir responden." onClose={() => setPreviewOpen(false)} className="sm:max-w-3xl"><PreviewCanvas draft={draft} /></CreatorFormDialog>

      <CreatorFormDialog open={publishOpen} title={published ? 'Terbitkan perubahan' : 'Terbitkan survei'} description="Penerbitan membuat versi baru yang dapat dibagikan kepada responden." onClose={() => setPublishOpen(false)} className="sm:max-w-xl">
        {publishToken !== null ? (
          <div className="flex flex-col gap-4">
            <CreatorBanner tone="success" title="Versi baru terbit">Bagikan tautan responden berikut.</CreatorBanner>
            {publishToken ? <Input readOnly value={absoluteRespondentUrl(publishToken)} aria-label="Tautan responden" onFocus={(event) => event.target.select()} /> : <p className="text-body-sm text-ink-muted">Token tidak ditampilkan lagi. Buka tab Bagikan untuk menerbitkan token baru.</p>}
            <DialogFooter><CreatorActionLink to={ROUTES.creatorShare(id)}>Buka Bagikan</CreatorActionLink><CreatorButton variant="secondary" onClick={() => setPublishOpen(false)}>Selesai</CreatorButton></DialogFooter>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div><h3 className="text-body font-bold text-ink">Checklist kesiapan</h3>
              <ul className="mt-2 flex flex-col gap-2 text-body-sm">
                {(publishInfo?.errors.length ? publishInfo.errors : problems).length === 0 ? <li className="flex items-center gap-2 text-success"><CheckIcon className="size-4" /> Siap diterbitkan</li> : (publishInfo?.errors.length ? publishInfo.errors : problems).slice(0, 8).map((problem) => <li key={problem} className="flex items-start gap-2 text-danger"><XIcon className="mt-0.5 size-4" /> {problem}</li>)}
              </ul>
            </div>
            {publishInfo?.changed && publishInfo.affected > 0 && <CreatorBanner tone="warning" title="Perubahan instrumen memengaruhi respons lama">{publishInfo.affected} respons pada versi sebelumnya tidak sepenuhnya sebanding dengan versi baru.</CreatorBanner>}
            {publishInfo?.changed && publishInfo.affected > 0 && <label className="flex min-h-11 items-center gap-2 text-body-sm"><Checkbox checked={acknowledged} onCheckedChange={(value) => setAcknowledged(value === true)} />Saya memahami perubahan instrumen ini.</label>}
            <DialogFooter>
              <CreatorButton variant="secondary" onClick={() => setPublishOpen(false)}>Batal</CreatorButton>
              <CreatorButton loading={publishing} disabled={(publishInfo?.errors.length ? publishInfo.errors.length : problems.length) > 0 || Boolean(publishInfo?.changed && publishInfo.affected > 0 && !acknowledged)} onClick={() => void doPublish()}>Terbitkan</CreatorButton>
            </DialogFooter>
          </div>
        )}
      </CreatorFormDialog>
    </Shell>
  );
}
