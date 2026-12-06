'use client';

import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type { ColumnDef } from '@tanstack/react-table';
import { FilePlus as FilePlusRune } from 'runeicons-react/icons/FilePlus';
import { Trash2 as Trash2Rune } from 'runeicons-react/icons/Trash2';
import { Copy } from 'runeicons-react/icons/Copy';
import { ChartLine } from 'runeicons-react/icons/ChartLine';
import { Pencil } from 'runeicons-react/icons/Pencil';
import { Plus } from 'runeicons-react/icons/Plus';
import { Shell } from '../components/Shell';
import { CircleLocal, ListChecksLocal, ListOrderedLocal, TextCursorInputLocal } from '../components/icons-local';
import {
  EmptyState,
  PlainLink,
} from '../components/ui';
import { StateView, SuccessBanner, ValidationSummary } from '../components/StateView';
import { Field } from '../components/ui/field';
import { DataTable } from '../components/data-table';
import { BusyButton } from '../components/BusyButton';
import { Button as UiButton } from '../components/ui/button';
import { Badge as UiBadge } from '../components/ui/badge';
import { Card as UiCard, CardContent as UiCardContent, CardDescription as UiCardDescription, CardHeader as UiCardHeader, CardTitle as UiCardTitle } from '../components/ui/card';
import { Label as UiLabel } from '../components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { Input as UiInput } from '../components/ui/input';
import { Textarea as UiTextarea } from '../components/ui/textarea';
import { TooltipProvider } from '../components/ui/tooltip';
import { withIconClass } from '../components/rune-icon';
import { CheckboxField, CreatorActionLink, CreatorBadge, CreatorBanner, CreatorButton, CreatorCard, CreatorConfirmDialog, CreatorDivider, CreatorLabel, CreatorMuted, CreatorPanel, CreatorSectionTitle, IconActionButton, IconActionLink } from './creator-ui';
import { useScreenState } from '../lib/state';
import { ROUTES, privacyRouteForOrganization } from '../lib/routes';
import { RespondentIntroPreview } from './Respondent';
import { findSurvey, questionsFor, optionsFor, surveys, versionsFor, editorVersionFor, draftVersionFor, publishedVersionFor } from '../lib/fixtures/surveys';
import { formatWIB } from '../lib/summary';
import { CONSENT_REQUIRED_LABEL, STATUS_LABEL } from '../lib/labels';
import { useToast } from '../components/Toast';
import { ApiError, previewSurveyChange, type SurveyPayload, type SurveyScope } from '../lib/api';
import { NavigationGuardProvider } from '../lib/navigation-guard';
import { absoluteRespondentUrl, rememberPublicLinkToken } from '../lib/public-link-token';
import { applyGeneratedQuestionCodes, generatedQuestionCodeMap } from '../lib/editor-sync';
import { ShortTextAnswer } from './Respondent';
import {
  allPublicLinks,
  canManageAs,
  createSurvey,
  duplicateVersion,
  publishVersion,
  saveDraft,
  surveyProfileOf,
  useStore,
  deleteDraftSurvey,
  surveyNoticeOf,
} from '../lib/store';

const STATUS_VARIANT = {
  draft: 'secondary',
  published: 'success',
  closed: 'warning',
  archived: 'outline',
} as const;

const CopyIcon = withIconClass(Copy);
const ChartLineIcon = withIconClass(ChartLine);
const PencilIcon = withIconClass(Pencil);
const PlusIcon = withIconClass(Plus);
const Circle = withIconClass(CircleLocal);
const FilePlus = withIconClass(FilePlusRune);
const ListChecks = withIconClass(ListChecksLocal);
const ListOrdered = withIconClass(ListOrderedLocal);
const TextCursorInput = withIconClass(TextCursorInputLocal);
const Trash2 = withIconClass(Trash2Rune);

const LIKERT_OPTION_GRID = 'grid grid-cols-[minmax(0,1fr)_4rem_2.75rem] items-start gap-2 sm:grid-cols-[minmax(0,1fr)_5rem_2.75rem]';

const QUESTION_TYPE_OPTIONS = [
  { value: 'likert', label: 'Likert numerik', icon: ListOrdered },
  { value: 'single_choice', label: 'Pilihan tunggal', icon: ListChecks },
  { value: 'short_text', label: 'Isian singkat', icon: TextCursorInput },
] as const;

export function inaccessibleSurveySubtitle(survey: unknown): string {
  return survey ? 'Akses hanya baca.' : 'Survei tidak ditemukan.';
}

export function saveSuccessCopy(hasDraft: boolean): { toast: string; title: string; metadataDetail: string | null } {
  return hasDraft
    ? { toast: 'Draf berhasil disimpan.', title: 'Draf tersimpan', metadataDetail: null }
    : {
        toast: 'Perubahan tersimpan.',
        title: 'Perubahan tersimpan',
        metadataDetail: 'Judul, tujuan, dan petunjuk diperbarui. Isi pertanyaan tidak berubah sehingga tidak ada draf baru untuk diterbitkan.',
      };
}

export function moveQuestionFocusTarget(questionKey: string, targetIndex: number, lastIndex: number, delta: -1 | 1): string {
  const sameDirection = delta === -1 ? 'up' : 'down';
  const focusDirection = targetIndex === 0 ? 'down' : targetIndex === lastIndex ? 'up' : sameDirection;
  return `move-${questionKey}-${focusDirection}`;
}

export function questionDeleteFocusTarget(questionKeys: string[], deletedKey: string): string {
  const index = questionKeys.indexOf(deletedKey);
  const remaining = questionKeys.filter((key) => key !== deletedKey);
  const target = index >= 0 ? remaining[index] ?? remaining[index - 1] : undefined;
  return target ? `delete-question-${target}` : 'add-question-empty';
}

export function optionDeleteFocusTarget(optionKeys: string[], deletedKey: string, questionKey: string): string {
  const index = optionKeys.indexOf(deletedKey);
  const remaining = optionKeys.filter((key) => key !== deletedKey);
  const target = index >= 0 ? remaining[index] ?? remaining[index - 1] : undefined;
  return target ? `delete-option-${target}` : `add-option-${questionKey}`;
}

export function MissingSurvey() {
  const { revision } = useStore();
  void revision;
  const pathname = usePathname() ?? '';
  const surveyId = pathname.match(/^\/creator\/surveys\/([^/]+)/)?.[1];
  const survey = surveyId ? findSurvey(surveyId) : undefined;
  if (survey) {
    return (
      <CreatorCard>
        <h2 className="text-h2 font-bold text-ink">Akses hanya baca</h2>
        <p className="mt-2 text-body text-ink-muted">Anda hanya memiliki akses baca ke survei ini.</p>
        <div className="mt-4"><CreatorActionLink to={ROUTES.creatorResults(survey.id)}>Buka hasil survei</CreatorActionLink></div>
      </CreatorCard>
    );
  }
  return (
    <CreatorCard>
      <h2 className="text-h2 font-bold text-ink">Survei tidak ditemukan</h2>
      <p className="mt-2 text-body text-ink-muted">Survei ini tidak ada dalam cakupan akun Anda.</p>
      <div className="mt-4"><CreatorActionLink to={ROUTES.creator}>Kembali ke daftar survei</CreatorActionLink></div>
    </CreatorCard>
  );
}

export function SurveyNav({ id }: { id: string }) {
  const pathname = usePathname() ?? '';
  const { session } = useStore();
  const survey = findSurvey(id);
  const canManage = canManageAs(session, survey);
  const links = canManage
    ? [
        { to: ROUTES.creatorEdit(id), label: 'Editor' },
        { to: ROUTES.creatorPreview(id), label: 'Pratinjau' },
        { to: ROUTES.creatorPublish(id), label: 'Publikasi' },
        { to: ROUTES.creatorShare(id), label: 'Bagikan' },
        { to: ROUTES.creatorResults(id), label: 'Hasil' },
        { to: ROUTES.creatorSettings(id), label: 'Pengaturan' },
        { to: ROUTES.creatorHistory(id), label: 'Riwayat' },
      ]
    : [{ to: ROUTES.creatorResults(id), label: 'Hasil' }];
  return (
    <div className="mb-5">
      <nav aria-label="Navigasi survei" className="flex flex-wrap gap-1 border-b border-n200 pb-2">
        {links.map((l) => (
          <CreatorActionLink
            key={l.to}
            to={l.to}
            variant="ghost"
            className="px-3 text-body-sm aria-[current=page]:bg-n100 aria-[current=page]:text-action"
            ariaCurrent={pathname === l.to ? 'page' : undefined}
          >
            {l.label}
          </CreatorActionLink>
        ))}
      </nav>
    </div>
  );
}

/* ---------------- Daftar survei ---------------- */

/** Draf dapat dihapus permanen hanya bila survei tidak pernah punya versi terbit. */
export function surveyNeverPublished(versionList: ReadonlyArray<{ published_at?: string | null }>): boolean {
  return versionList.every((version) => !version.published_at);
}

export function CreatorListPage() {
  const { state, link } = useScreenState('creator-list');
  const router = useRouter();
  const notify = useToast();
  const { revision, session } = useStore();
  void revision;
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'aktif' | 'semua' | 'draft' | 'published' | 'closed' | 'archived'>('aktif');
  const [scopeChoice, setScopeChoice] = useState<SurveyScope | null>(null);
  const [busy, setBusy] = useState(false);
  const [duplicating, setDuplicating] = useState<string | null>(null);
  const canCreate = session?.serverRole === 'creator';
  const scope: SurveyScope = scopeChoice ?? (session?.organizationId ? 'organization' : 'individual');
  const scopeHint =
    scope === 'organization'
      ? 'Lingkup organisasi: admin organisasi ikut mengelola dan melihat hasil.'
      : 'Lingkup individu: hanya Anda yang mengelola; admin organisasi tidak melihatnya.';
  const visible = surveys;
  const rows = visible.filter((s) => {
    if (filter === 'semua') return true;
    if (filter === 'aktif') return s.status !== 'archived';
    return s.status === filter;
  });
  const listEmptyMessage =
    filter === 'aktif' && visible.some((s) => s.status === 'archived') && rows.length === 0
      ? 'Semua survei disembunyikan sebagai arsip. Pilih filter Arsip untuk melihatnya.'
      : 'Tidak ada survei yang cocok.';
  const [deleteTarget, setDeleteTarget] = useState<(typeof visible)[number] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const listFocusRef = useRef<HTMLDivElement | null>(null);
  const hasSearchMatch = rows.some((s) => query.trim() === '' || s.title.toLowerCase().includes(query.trim().toLowerCase()));

  const columns: ColumnDef<(typeof visible)[number]>[] = [
    {
      accessorKey: 'title',
      header: 'Judul',
      enableHiding: false,
      cell: ({ row }) => {
        const s = row.original;
        const canManage = canManageAs(session, s);
        return (
          <div className="flex min-w-56 flex-col gap-1 whitespace-normal wrap-anywhere">
            <span className="font-bold text-foreground">{s.title}</span>
            <span className="text-caption text-muted-foreground">
              {canCreate && !canManage ? 'Diberikan akses · ' : ''}
              {s.organization_id ? 'Lingkup organisasi' : 'Lingkup individu'}
            </span>
          </div>
        );
      },
    },
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ row }) => <UiBadge variant={STATUS_VARIANT[row.original.status]}>{STATUS_LABEL[row.original.status]}</UiBadge>,
    },
    {
      id: 'versions',
      accessorFn: (s) => versionsFor(s.id).length,
      header: 'Versi',
      cell: ({ row }) => `${versionsFor(row.original.id).length} versi`,
    },
    {
      accessorKey: 'updated_at',
      header: 'Diperbarui',
      cell: ({ row }) => formatWIB(row.original.updated_at),
    },
    {
      id: 'actions',
      header: 'Aksi',
      meta: { className: 'w-px text-center sticky right-0 z-10 border-l border-border bg-card sm:static sm:border-l-0' },
      enableSorting: false,
      enableHiding: false,
      cell: ({ row }) => {
        const s = row.original;
        const canManage = canManageAs(session, s);
        return (
          <div className="flex items-center justify-center gap-1">
            {canManage && <IconActionLink to={link(ROUTES.creatorEdit(s.id))} label="Buka editor" icon={PencilIcon} />}
            <IconActionLink to={link(ROUTES.creatorResults(s.id))} label="Lihat hasil" icon={ChartLineIcon} />
            {canManage && (
              <IconActionButton
                label="Salin survei"
                icon={CopyIcon}
                loading={duplicating === s.id}
                disabled={duplicating !== null || state === 'closed'}
                onClick={() => {
                  setDuplicating(s.id);
                  void duplicateVersion(s.id)
                    .then((newId) => {
                      notify('Survei disalin tanpa respons, undangan, atau izin khusus.');
                      router.push(link(ROUTES.creatorEdit(newId)));
                    })
                    .catch((error: unknown) => notify(error instanceof Error ? error.message : 'Survei gagal disalin.', 'danger'))
                    .finally(() => setDuplicating(null));
                }}
              />
            )}
            {canManage && surveyNeverPublished(versionsFor(s.id)) && (
              <IconActionButton
                label={`Hapus draf ${s.title}`}
                icon={Trash2}
                danger
                disabled={deleting || duplicating !== null}
                onClick={() => setDeleteTarget(s)}
              />
            )}
          </div>
        );
      },
    },
  ];

  return (
    <Shell kind="creator" title="Daftar survei">
      <StateView
        routeId="creator-list"
        state={state}
        emptyTitle="Belum memiliki survei"
        emptyDetail="Buat draf pertama untuk mulai menyusun pertanyaan dan skala."
        emptyAction={<CreatorActionLink to={ROUTES.creatorEdit('s_demo1')}>Buka editor draf</CreatorActionLink>}
        permissionDetail="Daftar survei milik creator lain tidak dapat dibaca."
      >
        <div className="flex flex-col gap-5">
          {state === 'success' && (
            <SuccessBanner title="Draf tersimpan">
              <CreatorActionLink to={ROUTES.creatorEdit('s_demo1')} variant="secondary">Buka editor</CreatorActionLink>
            </SuccessBanner>
          )}
          {state === 'closed' && <CreatorBanner tone="warning" title="Ada versi yang ditutup">Survei dengan versi tertutup masih dapat dibaca riwayatnya.</CreatorBanner>}

          <UiCard className="@container/create-survey gap-0 overflow-hidden py-0">
            <UiCardHeader className="flex items-start gap-3 border-s-4 border-s-primary px-4 py-5 @md/create-survey:items-center @md/create-survey:px-6">
              <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                <FilePlus aria-hidden="true" className="size-5" />
              </span>
              <div className="min-w-0 space-y-1.5">
                <UiCardTitle className="text-lg leading-tight">
                  <h2>Buat survei baru</h2>
                </UiCardTitle>
                <UiCardDescription>
                  Draf selalu dimulai sebagai versi baru sebelum dapat diterbitkan.
                </UiCardDescription>
              </div>
            </UiCardHeader>
            <UiCardContent className={`border-t border-border bg-muted/35 px-4 py-4 @md/create-survey:px-6 ${
              session?.organizationId
                ? 'grid min-w-0 gap-x-4 gap-y-2 @md/create-survey:grid-cols-[minmax(0,1fr)_auto] @md/create-survey:items-center @3xl/create-survey:grid-cols-[minmax(12rem,17rem)_minmax(0,1fr)_auto]'
                : 'flex justify-end'
            }`}>
              {session?.organizationId && (
                <>
                  <UiLabel htmlFor="new-survey-scope" className="@md/create-survey:col-start-1 @md/create-survey:row-start-1">
                    Lingkup
                  </UiLabel>
                  <Select value={scope} onValueChange={(value) => setScopeChoice(value as SurveyScope)}>
                    <SelectTrigger
                      id="new-survey-scope"
                      aria-describedby="new-survey-scope-hint"
                      className="min-w-0 bg-background @md/create-survey:col-start-1 @md/create-survey:row-start-2"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper" align="start" className="rounded-lg">
                      <SelectItem value="organization">Organisasi</SelectItem>
                      <SelectItem value="individual">Individu</SelectItem>
                    </SelectContent>
                  </Select>
                  <p
                    id="new-survey-scope-hint"
                    className="max-w-[46ch] text-sm leading-snug text-muted-foreground @md/create-survey:col-span-2 @md/create-survey:row-start-3 @3xl/create-survey:col-span-1 @3xl/create-survey:col-start-2 @3xl/create-survey:row-start-2 @3xl/create-survey:border-s @3xl/create-survey:border-border @3xl/create-survey:ps-4"
                  >
                    {scopeHint}
                  </p>
                </>
              )}
              <BusyButton
                className="w-full text-wrap @md/create-survey:col-start-2 @md/create-survey:row-start-2 @md/create-survey:w-auto @3xl/create-survey:col-start-3"
                disabled={busy || !canCreate || state === 'closed'}
                loading={busy}
                onClick={() => {
                  setBusy(true);
                  void createSurvey(scope)
                    .then((newId) => {
                      notify('Draf baru dibuat.');
                      router.push(link(ROUTES.creatorEdit(newId)));
                    })
                    .catch((error: unknown) => notify(error instanceof Error ? error.message : 'Draf gagal dibuat.', 'danger'))
                    .finally(() => setBusy(false));
                }}
              >
                <PlusIcon aria-hidden="true" className="size-4" />
                {canCreate ? 'Buat draf baru' : 'Hanya creator dapat membuat survei'}
              </BusyButton>
            </UiCardContent>
          </UiCard>

          {rows.length === 0 ? (
            <EmptyState
              title={
                visible.length === 0
                  ? 'Belum memiliki survei'
                  : filter === 'aktif' && visible.every((s) => s.status === 'archived')
                    ? 'Semua survei tersembunyi sebagai arsip'
                    : 'Tidak ada survei pada status ini'
              }
            >
              {visible.length === 0
                ? 'Buat draf pertama untuk mulai menyusun pertanyaan dan skala.'
                : filter === 'aktif' && visible.every((s) => s.status === 'archived')
                  ? 'Pilih filter Arsip untuk melihatnya.'
                  : 'Ubah filter status untuk melihat survei lain.'}
            </EmptyState>
          ) : query.trim() !== '' && !hasSearchMatch ? (
            <div className="rounded-lg border border-dashed border-border bg-muted/40 p-6">
              <p className="text-h3 font-bold text-foreground">Hasil pencarian kosong</p>
              <p className="mt-1 text-body-sm text-muted-foreground">Tidak ada survei yang cocok dengan “{query}”.</p>
              <UiButton type="button" variant="outline" className="mt-3" onClick={() => setQuery('')}>
                Hapus kata kunci
              </UiButton>
            </div>
          ) : (
            <TooltipProvider>
              <DataTable
                columns={columns}
                data={rows}
                caption="Daftar survei yang dapat Anda kelola atau baca"
                emptyMessage={listEmptyMessage}
                title="Survei"
                compact
                filter={query}
                onFilterChange={setQuery}
                filterPlaceholder="Cari judul…"
                filterText={(s) => s.title}
                toolbarExtra={(
                  <Select value={filter} onValueChange={(value) => setFilter(value as typeof filter)}>
                    <SelectTrigger aria-label="Filter status" className="h-11 w-40">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="aktif">Aktif</SelectItem>
                      <SelectItem value="draft">Draf</SelectItem>
                      <SelectItem value="published">Terbit</SelectItem>
                      <SelectItem value="closed">Ditutup</SelectItem>
                      <SelectItem value="archived">Arsip</SelectItem>
                      <SelectItem value="semua">Semua</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              />
            </TooltipProvider>
          )}
          <div ref={listFocusRef} tabIndex={-1} aria-label="Daftar survei" className="outline-none" />
          <CreatorConfirmDialog
            open={deleteTarget !== null}
            tone="danger"
            busy={deleting}
            title={deleteTarget ? `Hapus draf “${deleteTarget.title}”?` : 'Hapus draf?'}
            detail="Draf dan semua pertanyaannya dihapus permanen dan tidak dapat dipulihkan."
            confirmLabel="Hapus draf"
            cancelLabel="Batal"
            onClose={() => setDeleteTarget(null)}
            onConfirm={() => {
              if (!deleteTarget) return;
              setDeleting(true);
              void deleteDraftSurvey(deleteTarget.id)
                .then(() => {
                  notify('Draf dihapus.');
                  setDeleteTarget(null);
                  window.setTimeout(() => listFocusRef.current?.focus(), 0);
                })
                .catch((error: unknown) => notify(error instanceof Error ? error.message : 'Draf gagal dihapus.', 'danger'))
                .finally(() => setDeleting(false));
            }}
          />
        </div>
      </StateView>
    </Shell>
  );
}

/* ---------------- Editor ---------------- */

interface EditableOption {
  key: string;
  label: string;
  value: string;
}

interface EditableQuestion {
  key: string;
  code: string;
  type: 'likert' | 'short_text' | 'single_choice';
  required: boolean;
  section: string;
  label: string;
  hint: string;
  group_code: string;
  dimension_code: string;
  direction: string | null;
  options: EditableOption[];
}

type PendingDelete =
  | { kind: 'question'; key: string; label: string }
  | { kind: 'option'; questionKey: string; key: string; label: string };

let editorKeyCounter = 0;
function nextEditorKey(prefix: string): string {
  editorKeyCounter += 1;
  return `${prefix}-${editorKeyCounter}`;
}

function editableQuestionsFor(versionId: string, drafts: Record<string, { codes: Record<string, string> }>, surveyId: string): EditableQuestion[] {
  return questionsFor(versionId).map((question) => ({
    key: question.id,
    code: drafts[surveyId]?.codes[question.id] ?? question.code,
    type: question.type,
    required: question.required,
    section: question.section,
    label: question.label,
    hint: question.hint ?? '',
    group_code: question.group_code ?? '',
    dimension_code: question.dimension_code ?? '',
    direction: question.direction ?? null,
    options: optionsFor(question.id).map((option) => ({
      key: option.id,
      label: option.label,
      value: String(option.value ?? 0),
    })),
  }));
}

function blankQuestion(): EditableQuestion {
  return {
    key: nextEditorKey('q'),
    code: '',
    type: 'likert',
    required: true,
    section: 'Bagian 1',
    label: '',
    hint: '',
    group_code: '',
    dimension_code: '',
    direction: null,
    options: [
      { key: nextEditorKey('o'), label: '', value: '1' },
      { key: nextEditorKey('o'), label: '', value: '2' },
    ],
  };
}

export function EditorPage({ id }: { id: string }) {
  const notify = useToast();
  const { drafts, revision, session } = useStore();
  const profile = surveyProfileOf(id);
  void revision;
  const survey = findSurvey(id);
  const canManage = canManageAs(session, survey);
  const { state } = useScreenState('creator-edit');
  const activeVersion = editorVersionFor(id);
  const [title, setTitle] = useState(drafts[id]?.title ?? survey?.title ?? '');
  const [purpose, setPurpose] = useState(survey?.purpose ?? '');
  const [instructions, setInstructions] = useState(survey?.instructions ?? '');
  const [editorQuestions, setEditorQuestions] = useState<EditableQuestion[]>(() =>
    activeVersion ? editableQuestionsFor(activeVersion.id, drafts, id) : [],
  );
  const [saved, setSaved] = useState<{ at: string; hasDraft: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [pendingSave, setPendingSave] = useState<{ payload: SurveyPayload; savedQuestions: EditableQuestion[]; affectedResponses: number } | null>(null);
  const saveTriggerRef = useRef<HTMLButtonElement | null>(null);
  const deleteTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [editorFocusTarget, setEditorFocusTarget] = useState<string | null>(null);
  const baselineRef = useRef<string | null>(null);
  const latestEditorStateRef = useRef({ title, purpose, instructions, editorQuestions });
  const snapshot = JSON.stringify({ title, purpose, instructions, editorQuestions });

  useEffect(() => {
    latestEditorStateRef.current = { title, purpose, instructions, editorQuestions };
  }, [title, purpose, instructions, editorQuestions]);

  useEffect(() => {
    if (baselineRef.current === null) {
      baselineRef.current = snapshot;
      return;
    }
    setDirty(snapshot !== baselineRef.current);
  }, [snapshot]);

  useEffect(() => {
    if (pendingSave || busy || !saveTriggerRef.current) return;
    saveTriggerRef.current.focus();
    saveTriggerRef.current = null;
  }, [pendingSave, busy]);

  useEffect(() => {
    if (!editorFocusTarget) return;
    const element = Array.from(document.querySelectorAll<HTMLElement>('[data-editor-focus]'))
      .find((candidate) => candidate.dataset.editorFocus === editorFocusTarget);
    element?.focus();
    setEditorFocusTarget(null);
  }, [editorFocusTarget, editorQuestions]);

  const duplicate = editorQuestions
    .map((question) => question.code.trim().toUpperCase())
    .filter((code, index, list) => code !== '' && list.indexOf(code) !== index);
  const duplicateSet = new Set(duplicate);
  const missingLabel = editorQuestions
    .map((question, index) => ({ question, index }))
    .filter(({ question }) => question.label.trim() === '');
  const invalidOptions = editorQuestions
    .map((question, index) => ({ question, index }))
    .filter(({ question }) => {
      if (question.type === 'short_text') return question.options.length > 0;
      return question.options.length < 2 || question.options.some((option) => option.label.trim() === '');
    });
  const issues: string[] = [
    ...(title.trim() === '' ? ['Judul survei belum diisi.'] : []),
    ...(editorQuestions.length === 0 ? ['Minimal satu pertanyaan diperlukan.'] : []),
    ...(duplicate.length > 0 ? [`Kode item duplikat: ${[...new Set(duplicate)].join(', ')}.`] : []),
    ...(missingLabel.length > 0 ? [`Item tanpa label: ${missingLabel.map(({ question, index }) => question.code.trim() || `pertanyaan ${index + 1}`).join(', ')}.`] : []),
    ...(invalidOptions.length > 0
      ? [`Opsi belum lengkap pada: ${invalidOptions.map(({ question, index }) => question.code.trim() || `pertanyaan ${index + 1}`).join(', ')}. Pilihan non-teks memerlukan minimal dua opsi berlabel.`]
      : []),
  ];
  if (state === 'validation') {
    issues.push('Draf belum lengkap: periksa kembali kode, label, dan opsi item.');
  }
  const showIssues = attempted || state === 'validation';

  if (!survey || !canManage) {
    return (
      <Shell kind="creator" title="Editor instrumen" subtitle={inaccessibleSurveySubtitle(survey)}>
        <MissingSurvey />
      </Shell>
    );
  }

  const patchQuestion = (key: string, patch: Partial<EditableQuestion>) => {
    setEditorQuestions((current) => current.map((question) => (question.key === key ? { ...question, ...patch } : question)));
  };

  const patchOption = (questionKey: string, optionKey: string, patch: Partial<EditableOption>) => {
    setEditorQuestions((current) =>
      current.map((question) =>
        question.key === questionKey
          ? {
              ...question,
              options: question.options.map((option) => (option.key === optionKey ? { ...option, ...patch } : option)),
            }
          : question,
      ),
    );
  };

  const addOption = (question: EditableQuestion) => {
    let value = question.options.length + 1;
    if (question.type === 'single_choice') {
      const usedValues = new Set(question.options.map((option) => Number(option.value)));
      while (usedValues.has(value)) value += 1;
    }
    patchQuestion(question.key, {
      options: [...question.options, { key: nextEditorKey('o'), label: '', value: String(value) }],
    });
  };

  const insertQuestion = (index: number) => {
    const question = blankQuestion();
    setEditorFocusTarget(`question-label-${question.key}`);
    setEditorQuestions((current) => [...current.slice(0, index), question, ...current.slice(index)]);
  };

  const moveQuestion = (index: number, delta: -1 | 1, questionKey: string) => {
    const target = index + delta;
    if (target < 0 || target >= editorQuestions.length) return;
    setEditorFocusTarget(moveQuestionFocusTarget(questionKey, target, editorQuestions.length - 1, delta));
    setEditorQuestions((current) => {
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      const [moved] = next.splice(index, 1);
      if (moved) next.splice(target, 0, moved);
      return next;
    });
  };

  const cancelDelete = () => {
    const trigger = deleteTriggerRef.current;
    setPendingDelete(null);
    window.setTimeout(() => {
      trigger?.focus();
      if (deleteTriggerRef.current === trigger) deleteTriggerRef.current = null;
    }, 0);
  };

  const confirmDelete = () => {
    if (!pendingDelete) return;
    if (pendingDelete.kind === 'question') {
      setEditorFocusTarget(questionDeleteFocusTarget(editorQuestions.map((question) => question.key), pendingDelete.key));
      setEditorQuestions((current) => current.filter((question) => question.key !== pendingDelete.key));
      notify('Pertanyaan dihapus dari draf.');
    } else {
      const question = editorQuestions.find((item) => item.key === pendingDelete.questionKey);
      setEditorFocusTarget(optionDeleteFocusTarget(question?.options.map((option) => option.key) ?? [], pendingDelete.key, pendingDelete.questionKey));
      setEditorQuestions((current) => current.map((item) => (
        item.key === pendingDelete.questionKey
          ? { ...item, options: item.options.filter((option) => option.key !== pendingDelete.key) }
          : item
      )));
      notify('Opsi dihapus dari draf.');
    }
    deleteTriggerRef.current = null;
    setPendingDelete(null);
  };

  const persistDraft = async (payload: SurveyPayload, savedQuestionsSnapshot: EditableQuestion[]) => {
    const at = await saveDraft(id, payload);
    const freshVersion = editorVersionFor(id);
    const serverQuestions = freshVersion ? questionsFor(freshVersion.id) : [];
    const generatedCodes = generatedQuestionCodeMap(savedQuestionsSnapshot, payload.questions, serverQuestions);
    const savedQuestions = applyGeneratedQuestionCodes(savedQuestionsSnapshot, generatedCodes);
    setEditorQuestions((current) => applyGeneratedQuestionCodes(current, generatedCodes));
    baselineRef.current = JSON.stringify({
      title: payload.title,
      purpose: payload.purpose,
      instructions: payload.instructions,
      editorQuestions: savedQuestions,
    });
    const latest = latestEditorStateRef.current;
    const latestSnapshot = JSON.stringify({
      title: latest.title,
      purpose: latest.purpose,
      instructions: latest.instructions,
      editorQuestions: applyGeneratedQuestionCodes(latest.editorQuestions, generatedCodes),
    });
    setDirty(latestSnapshot !== baselineRef.current);
    const hasDraft = freshVersion?.status === 'draft';
    setSaved({ at, hasDraft });
    setPendingSave(null);
    notify(saveSuccessCopy(hasDraft).toast);
  };

  const reportSaveError = (error: unknown) => {
    let message = error instanceof Error ? error.message : 'Draf gagal disimpan.';
    if (error instanceof ApiError && error.details && typeof error.details === 'object') {
      const details = error.details as { field?: unknown; max?: unknown };
      const labels: Record<string, string> = {
        title: 'Judul survei',
        purpose: 'Tujuan survei',
        instructions: 'Petunjuk pengisian',
        object_label: 'Nama objek',
      };
      if (typeof details.field === 'string' && typeof details.max === 'number' && labels[details.field]) {
        message = `${labels[details.field]} maksimal ${details.max} karakter.`;
      }
    }
    setSaveError(message);
    notify(message, 'danger');
  };

  const onSave = (event: MouseEvent<HTMLButtonElement>) => {
    const trigger = event.currentTarget;
    setAttempted(true);
    setSaveError(null);
    if (editorQuestions.length === 0) return;
    setBusy(true);
    const payload: SurveyPayload = {
      title,
      purpose,
      object_label: survey.object_label,
      instructions,
      questions: editorQuestions.map((question) => ({
        code: question.code.trim(),
        type: question.type,
        required: question.required,
        section: question.section.trim() || 'Bagian 1',
        label: question.label.trim(),
        hint: question.hint.trim() || null,
        group_code: question.group_code.trim() || null,
        dimension_code: question.dimension_code.trim() || null,
        direction: question.direction,
        options: question.type === 'short_text'
          ? []
          : question.options.map((option, optionIndex) => ({
              label: option.label,
              value: option.value.trim() === '' ? optionIndex + 1 : Number(option.value),
            })),
      })),
    };
    void previewSurveyChange(id, payload)
      .then(async ({ instrumentChange }) => {
        if (instrumentChange.changed && instrumentChange.affectedResponses > 0) {
          saveTriggerRef.current = trigger;
          setPendingSave({ payload, savedQuestions: editorQuestions, affectedResponses: instrumentChange.affectedResponses });
          return;
        }
        await persistDraft(payload, editorQuestions);
      })
      .catch(reportSaveError)
      .finally(() => setBusy(false));
  };

  return (
    <>
      <NavigationGuardProvider dirty={dirty} message="Perubahan editor belum disimpan. Tinggalkan halaman ini?">
        <Shell kind="creator" title="Editor instrumen" subtitle="Susun judul, petunjuk, kode item, dan urutan. Draf tersimpan di server." bottomInset>
          <StateView
        routeId="creator-edit"
        state={state}
        emptyTitle="Belum ada pertanyaan"
        emptyDetail="Draf ini belum memiliki item. Tambahkan bagian dan pertanyaan sebelum diterbitkan."
        emptyAction={<CreatorActionLink to={ROUTES.creatorPublish(id)} variant="secondary">Lihat validasi publikasi</CreatorActionLink>}
        permissionDetail="Hanya pemilik atau admin organisasi survei yang dapat mengubah draf ini."
      >
        <div className="flex flex-col gap-5">

          <SurveyNav id={id} />

          {state === 'success' && <SuccessBanner title="Draf disimpan">Perubahan tersimpan dan tetap tersedia saat Anda kembali.</SuccessBanner>}
          {showIssues && issues.length > 0 && (
            <ValidationSummary items={issues} />
          )}
          {saved && (
            <CreatorBanner tone="success" title={saveSuccessCopy(saved.hasDraft).title}>
              {saved.hasDraft ? `Disimpan ${formatWIB(saved.at)}.` : saveSuccessCopy(false).metadataDetail}
            </CreatorBanner>
          )}
          {saveError && <CreatorBanner tone="danger" title="Draf gagal disimpan">{saveError}</CreatorBanner>}

          <div className="grid gap-5 lg:grid-cols-[1fr_280px]">
            <div className="flex min-w-0 flex-col gap-5">
              <CreatorCard className="flex flex-col gap-4">
                <CreatorSectionTitle>Metadata survei</CreatorSectionTitle>
                <Field
                  id="judul-survei"
                  label="Judul survei"
                  required
                  error={showIssues && title.trim() === '' ? 'Judul survei wajib diisi.' : undefined}
                >
                  {(aria) => <UiInput {...aria} maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />}
                </Field>
                <Field id="tujuan-survei" label="Tujuan" required hint="Ditampilkan pada pemberitahuan responden.">
                  {(aria) => <UiTextarea {...aria} maxLength={2000} value={purpose} onChange={(e) => setPurpose(e.target.value)} />}
                </Field>
                <Field id="petunjuk-survei" label="Petunjuk pengisian">
                  {(aria) => <UiTextarea {...aria} maxLength={2000} value={instructions} onChange={(e) => setInstructions(e.target.value)} />}
                </Field>
              </CreatorCard>

              <CreatorCard className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CreatorSectionTitle>Pertanyaan</CreatorSectionTitle>
                  <CreatorBadge tone="info">Versi {activeVersion?.number ?? 'Belum ada'}</CreatorBadge>
                </div>
                <CreatorDivider />
                {editorQuestions.length === 0 ? (
                  <div className="flex flex-col items-start gap-3">
                    <CreatorMuted>Belum ada item pada versi ini. Tambahkan pertanyaan pertama sebelum menyimpan atau menerbitkan.</CreatorMuted>
                    <CreatorButton variant="secondary" onClick={() => insertQuestion(0)} data-editor-focus="add-question-empty">Tambah pertanyaan</CreatorButton>
                  </div>
                ) : (
                  <ol className="flex flex-col gap-4">
                    {editorQuestions.map((question, index) => (
                      <li key={question.key} className="rounded-md border border-n200 p-4">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                          <div className="min-w-0 flex-1">
                            <CreatorLabel>{question.section || 'Bagian 1'}</CreatorLabel>
                            <p className="mt-1 text-body font-bold text-ink">{index + 1}. {question.label || 'Pertanyaan tanpa label'}</p>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <CreatorButton variant="ghost" disabled={index === 0} onClick={() => moveQuestion(index, -1, question.key)} aria-label={`Naikkan pertanyaan ${index + 1}`} data-editor-focus={`move-${question.key}-up`}>Naik</CreatorButton>
                            <CreatorButton variant="ghost" disabled={index === editorQuestions.length - 1} onClick={() => moveQuestion(index, 1, question.key)} aria-label={`Turunkan pertanyaan ${index + 1}`} data-editor-focus={`move-${question.key}-down`}>Turun</CreatorButton>
                            <CreatorButton
                              variant="ghost"
                              className="text-danger hover:bg-danger-soft"
                              onClick={(event) => {
                                deleteTriggerRef.current = event.currentTarget;
                                setPendingDelete({
                                  kind: 'question',
                                  key: question.key,
                                  label: question.label || `Pertanyaan ${index + 1}`,
                                });
                              }}
                              aria-label={`Hapus pertanyaan ${index + 1}`}
                              data-editor-focus={`delete-question-${question.key}`}
                            >
                              Hapus
                            </CreatorButton>
                          </div>
                        </div>
                        <div className="mt-3 grid gap-3 sm:grid-cols-2">
                          <Field
                            id={`code-${question.key}`}
                            label="Kode item"
                            hint="Unik per versi. Kode ini menjadi nama kolom di ekspor CSV."
                            error={showIssues && duplicateSet.has(question.code.trim().toUpperCase()) ? 'Kode item duplikat pada versi ini.' : undefined}
                          >
                            {(aria) => (
                              <UiInput
                                {...aria}
                                maxLength={40}
                                value={question.code}
                                onChange={(e) => patchQuestion(question.key, { code: e.target.value })}
                                placeholder="Contoh: KEPUASAN1"
                                className="font-mono"
                              />
                            )}
                          </Field>
                          <Field id={`type-${question.key}`} label="Tipe pertanyaan">
                            {(aria) => (
                              <Select
                                value={question.type}
                                onValueChange={(value) => {
                                  const type = value as EditableQuestion['type'];
                                  const options = type === 'short_text'
                                    ? []
                                    : question.options.length >= 2
                                      ? question.options
                                      : [
                                          { key: nextEditorKey('o'), label: '', value: '1' },
                                          { key: nextEditorKey('o'), label: '', value: '2' },
                                        ];
                                  patchQuestion(question.key, {
                                    type,
                                    options: type === 'single_choice'
                                      ? options.map((option, index) => ({ ...option, value: String(index + 1) }))
                                      : options,
                                  });
                                }}
                              >
                                <SelectTrigger {...aria} className="min-w-0 bg-card font-medium hover:border-primary/50 data-[state=open]:border-primary">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent position="popper" align="start" className="min-w-44 rounded-xl border-border shadow-lg">
                                  {QUESTION_TYPE_OPTIONS.map(({ value, label, icon: Icon }) => (
                                    <SelectItem
                                      key={value}
                                      value={value}
                                      className="min-h-11 cursor-pointer rounded-lg data-[state=checked]:bg-primary/10 data-[state=checked]:font-medium data-[state=checked]:text-primary"
                                    >
                                      <Icon aria-hidden="true" className="size-4 text-primary" />
                                      {label}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            )}
                          </Field>
                        </div>
                        <div className="mt-3 flex flex-col gap-3">
                          <Field
                            id={`label-${question.key}`}
                            label="Label pertanyaan"
                            required
                            error={showIssues && question.label.trim() === '' ? 'Label pertanyaan wajib diisi.' : undefined}
                          >
                            {(aria) => (
                              <UiInput {...aria} maxLength={1000} value={question.label} onChange={(e) => patchQuestion(question.key, { label: e.target.value })} data-editor-focus={`question-label-${question.key}`} />
                            )}
                          </Field>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <Field id={`section-${question.key}`} label="Bagian">
                              {(aria) => (
                                <UiInput {...aria} maxLength={200} value={question.section} onChange={(e) => patchQuestion(question.key, { section: e.target.value })} />
                              )}
                            </Field>
                            <Field id={`hint-${question.key}`} label="Petunjuk item">
                              {(aria) => (
                                <UiInput {...aria} maxLength={1000} value={question.hint} onChange={(e) => patchQuestion(question.key, { hint: e.target.value })} />
                              )}
                            </Field>
                            <Field id={`group-${question.key}`} label="Kode grup" hint="Opsional. Mengelompokkan item di kolom grup ekspor CSV.">
                              {(aria) => (
                                <UiInput {...aria} maxLength={120} value={question.group_code} onChange={(e) => patchQuestion(question.key, { group_code: e.target.value })} placeholder="Contoh: KEPUASAN" className="font-mono" />
                              )}
                            </Field>
                            <Field id={`dimension-${question.key}`} label="Dimensi" hint="Opsional. Label tema untuk analisis; ikut diekspor di kolom dimensi.">
                              {(aria) => (
                                <UiInput {...aria} maxLength={120} value={question.dimension_code} onChange={(e) => patchQuestion(question.key, { dimension_code: e.target.value })} placeholder="Contoh: MOTIVASI" className="font-mono" />
                              )}
                            </Field>
                          </div>
                          {question.type === 'short_text' && (
                            <fieldset disabled className="min-w-0 rounded-sm border border-n200 bg-n50 p-3">
                              <ShortTextAnswer
                                id={`answer-example-${question.key}`}
                                required={question.required}
                                hint="Contoh kolom yang akan diisi responden."
                              />
                            </fieldset>
                          )}
                          <CheckboxField
                            id={`required-${question.key}`}
                            label="Wajib dijawab"
                            checked={question.required}
                            onChange={(checked) => patchQuestion(question.key, { required: checked })}
                          />
                        </div>
                        {question.type !== 'short_text' && (
                          <div className="mt-4 rounded-lg border border-border bg-muted/25 p-3 sm:p-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <CreatorLabel>
                                {question.type === 'single_choice' ? 'Opsi jawaban' : 'Opsi dan nilai skala'}
                              </CreatorLabel>
                              <CreatorButton variant="ghost" onClick={() => addOption(question)} data-editor-focus={`add-option-${question.key}`}>
                                Tambah opsi
                              </CreatorButton>
                            </div>
                            <div className="mt-2 flex flex-col gap-2">
                              {question.type === 'likert' && question.options.length > 0 && (
                                <div aria-hidden="true" className={`${LIKERT_OPTION_GRID} text-sm/5 font-semibold text-foreground`}>
                                  <span>Label opsi</span>
                                  <span className="text-center">Nilai</span>
                                </div>
                              )}
                              {question.options.map((option, optionIndex) => (
                                <div
                                  key={option.key}
                                  className={question.type === 'likert'
                                    ? LIKERT_OPTION_GRID
                                    : 'grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2'}
                                >
                                  {question.type === 'single_choice' && (
                                    <span className="flex h-11 items-center text-muted-foreground">
                                      <Circle aria-hidden="true" className="size-5" />
                                    </span>
                                  )}
                                  <Field
                                    id={`option-label-${option.key}`}
                                    label={`Label opsi ${optionIndex + 1}`}
                                    className="[&>label]:sr-only"
                                    error={showIssues && option.label.trim() === '' ? 'Label opsi wajib diisi.' : undefined}
                                  >
                                    {(aria) => (
                                      <UiInput
                                        {...aria}
                                        maxLength={300}
                                        value={option.label}
                                        onChange={(e) => patchOption(question.key, option.key, { label: e.target.value })}
                                        placeholder={`Opsi ${optionIndex + 1}`}
                                        className="bg-background"
                                      />
                                    )}
                                  </Field>
                                  {question.type === 'likert' && (
                                    <Field
                                      id={`option-value-${option.key}`}
                                      label={`Nilai opsi ${optionIndex + 1}`}
                                      className="[&>label]:sr-only"
                                    >
                                      {(aria) => (
                                        <UiInput
                                          {...aria}
                                          type="number"
                                          value={option.value}
                                          onChange={(e) => patchOption(question.key, option.key, { value: e.target.value })}
                                          className="bg-background px-2 text-center font-mono"
                                        />
                                      )}
                                    </Field>
                                  )}
                                  <CreatorButton
                                    variant="ghost"
                                    className="w-11 px-0! text-muted-foreground hover:bg-danger-soft hover:text-danger"
                                    onClick={(event) => {
                                      deleteTriggerRef.current = event.currentTarget;
                                      setPendingDelete({
                                        kind: 'option',
                                        questionKey: question.key,
                                        key: option.key,
                                        label: option.label || `Opsi ${optionIndex + 1}`,
                                      });
                                    }}
                                    aria-label={`Hapus opsi ${optionIndex + 1} pada pertanyaan ${index + 1}`}
                                    data-editor-focus={`delete-option-${option.key}`}
                                  >
                                    <Trash2 aria-hidden="true" className="size-4" />
                                  </CreatorButton>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                        <div className="mt-4 flex justify-end">
                          <CreatorButton
                            variant="secondary"
                            onClick={() => insertQuestion(index + 1)}
                            aria-label={`Tambah pertanyaan setelah pertanyaan ${index + 1}`}
                          >
                            Tambah pertanyaan
                          </CreatorButton>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </CreatorCard>
            </div>

            <div className="flex flex-col gap-4 lg:sticky lg:top-24 lg:self-start">
              <CreatorPanel className="h-fit">
                <CreatorSectionTitle>Kebijakan yang berlaku</CreatorSectionTitle>
                <p className="mt-2 text-body-sm text-ink">{profile?.organization_name ?? 'Belum dimuat'}</p>
                <p className="mt-2 text-caption text-ink-muted">
                  Bukti pendukung persetujuan:{' '}
                  {CONSENT_REQUIRED_LABEL[survey.consent_required ?? 'tidak']}
                </p>
                <p className="mt-1 text-annotation text-ink-muted">
                  {profile?.source === 'organization'
                    ? 'Kebijakan organisasi'
                    : profile?.source === 'platform'
                      ? 'Kebijakan platform'
                      : 'Sumber kebijakan belum tersedia'}
                </p>
              </CreatorPanel>
              <CreatorPanel className="h-fit">
                <CreatorSectionTitle>Tindakan</CreatorSectionTitle>
                <div className="mt-3 flex flex-col gap-2">
                  <div className="hidden lg:block">
                    <CreatorButton variant="primary" block onClick={onSave} loading={busy} disabled={busy || state === 'loading' || state === 'closed'}>Simpan draf</CreatorButton>
                  </div>
                  {dirty && <p className="text-caption font-bold text-danger">Perubahan belum disimpan.</p>}
                  <CreatorActionLink to={ROUTES.creatorPreview(id)} variant="secondary" block disabled={dirty} disabledReason="Simpan draf atau batalkan perubahan terlebih dahulu">Lihat pratinjau</CreatorActionLink>
                  <CreatorActionLink to={ROUTES.creatorPublish(id)} variant="secondary" block disabled={dirty} disabledReason="Simpan draf atau batalkan perubahan terlebih dahulu">Lanjut ke publikasi</CreatorActionLink>
                </div>
                <p className="mt-3 text-caption text-ink-muted">
                  Satu tombol Simpan draf menyimpan seluruh draf, semua item sekaligus. Pratinjau dan publikasi baru tersedia
                  setelah perubahan disimpan. Menyalin survei tidak membawa respons, undangan, atau bukti persetujuan.
                </p>
              </CreatorPanel>
            </div>
          </div>

          <div role="region" aria-label="Aksi editor" className="fixed inset-x-0 bottom-0 z-20 border-t border-n200 bg-n0 px-4 py-3 lg:hidden">
            <div className="mx-auto grid max-w-[1200px] grid-cols-2 gap-2">
              <CreatorButton variant="primary" block onClick={onSave} loading={busy} disabled={busy || state === 'loading' || state === 'closed'}>Simpan draf</CreatorButton>
              <CreatorActionLink to={ROUTES.creatorPublish(id)} variant="secondary" block disabled={dirty} disabledReason="Simpan draf atau batalkan perubahan terlebih dahulu">Publikasi</CreatorActionLink>
            </div>
          </div>
        </div>
      </StateView>

        </Shell>
      </NavigationGuardProvider>
      <CreatorConfirmDialog
        open={pendingSave !== null}
        title="Simpan perubahan pertanyaan?"
        detail={`${new Intl.NumberFormat('id-ID').format(pendingSave?.affectedResponses ?? 0)} jawaban terdampak. Jawaban lama tidak akan sebanding dengan versi baru. Jawaban yang sudah masuk tetap tersimpan.`}
        confirmLabel="Tetap simpan draf"
        tone="primary"
        busy={busy}
        onClose={() => setPendingSave(null)}
        onConfirm={() => {
          if (!pendingSave) return;
          setSaveError(null);
          setBusy(true);
          void persistDraft(pendingSave.payload, pendingSave.savedQuestions)
            .catch(reportSaveError)
            .finally(() => setBusy(false));
        }}
      />
      <CreatorConfirmDialog
        open={Boolean(pendingDelete)}
        title={pendingDelete
          ? `Hapus ${pendingDelete.kind === 'option' ? 'opsi' : 'pertanyaan'} “${pendingDelete.label}”?`
          : 'Hapus item ini?'}
        detail={pendingDelete
          ? `${pendingDelete.kind === 'option' ? 'Opsi' : 'Pertanyaan'} ini akan dihapus dari draf. Perubahan baru tersimpan setelah Anda menekan Simpan draf.`
          : ''}
        confirmLabel={pendingDelete?.kind === 'option' ? 'Hapus opsi' : 'Hapus pertanyaan'}
        onClose={cancelDelete}
        onConfirm={confirmDelete}
      />
    </>
  );
}

/* ---------------- Pratinjau ---------------- */

export function PreviewPage({ id }: { id: string }) {
  const survey = findSurvey(id);
  const { session, revision } = useStore();
  void revision;
  const canManage = canManageAs(session, survey);
  const { state, link } = useScreenState('creator-preview');
  const version = editorVersionFor(id);
  const items = version ? questionsFor(version.id) : [];

  if (!survey || !canManage) {
    return (
      <Shell kind="creator" title="Pratinjau tampilan responden" subtitle={inaccessibleSurveySubtitle(survey)}>
        <MissingSurvey />
      </Shell>
    );
  }

  return (
    <Shell kind="creator" title="Pratinjau tampilan responden" subtitle="Pratinjau terpisah dari data produksi.">
      <StateView
        routeId="creator-preview"
        state={state}
        emptyTitle="Belum ada item untuk dipratinjau"
        emptyDetail="Tambahkan pertanyaan pada editor terlebih dahulu."
        permissionDetail="Pratinjau hanya tersedia bagi pemilik atau admin organisasi survei."
      >
        <div className="flex flex-col gap-5">

          <SurveyNav id={id} />
          <CreatorBanner tone="info" title="Mode pratinjau">
            Jawaban di sini hanya untuk memeriksa tampilan. Tidak ada yang tercatat sebagai respons.
          </CreatorBanner>
          {state === 'validation' && <ValidationSummary items={['Pada simulasi ini satu item wajib belum berlabel.', 'Periksa nilai opsi sebelum publikasi.']} />}
          {state === 'success' && <SuccessBanner title="Pratinjau selesai">Lanjutkan ke publikasi untuk menerbitkan versi.</SuccessBanner>}

          {(() => {
            const notice = surveyNoticeOf(id);
            const profile = surveyProfileOf(id);
            if (!notice) return null;
            return (
              <CreatorCard className="flex flex-col gap-4">
                <div>
                  <CreatorSectionTitle>Langkah pengantar yang dilihat responden</CreatorSectionTitle>
                  <p className="mt-1 text-body-sm text-ink-muted">Baca saja: persetujuan tidak dapat dicatat dari pratinjau.</p>
                </div>
                <CreatorDivider />
                <RespondentIntroPreview
                  title={survey.title}
                  purpose={survey.purpose}
                  organizer={profile?.organization_name ?? null}
                  organizationScoped={Boolean(survey.organization_id)}
                  objectLabel={survey.object_label}
                  notice={notice}
                  contact={profile?.data_request_contact ?? null}
                  guardianRequired={survey.consent_required === 'wajib_upload'}
                  privacyHref={survey.organization_id ? privacyRouteForOrganization(survey.organization_id) : ROUTES.privacy}
                />
              </CreatorCard>
            );
          })()}
          <CreatorCard className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CreatorSectionTitle>{survey.title}</CreatorSectionTitle>
                <p className="mt-1 text-body-sm text-ink-muted">{survey.purpose}</p>
              </div>
              <CreatorBadge tone="info">Versi {version?.number ?? 'Belum ada'}</CreatorBadge>
            </div>
            <CreatorDivider />
            {items.map((q) => (
              <fieldset key={q.id} className="flex flex-col gap-2 border-0 p-0">
                <legend className="text-body font-bold text-ink">
                  {q.order}. {q.label} {q.required && <span className="text-danger">*</span>}
                  {q.required && <span className="sr-only"> (wajib)</span>}
                </legend>
                {q.type !== 'short_text' ? (
                  <div className="flex flex-wrap gap-2">
                    {optionsFor(q.id).map((o) => (
                      <label key={o.id} className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-md border border-n200 px-3 text-body-sm text-ink">
                        <input type="radio" name={`preview-${q.id}`} className="size-5 accent-action" />
                        {o.label}
                        {q.type === 'likert' && <span className="font-mono text-caption text-ink-muted">({o.value})</span>}
                      </label>
                    ))}
                  </div>
                ) : (
                  <ShortTextAnswer id={`preview-${q.id}-text`} required={q.required} hint={q.hint} />
                )}
                {q.type !== 'short_text' && q.hint && <p className="text-caption text-ink-muted">{q.hint}</p>}
              </fieldset>
            ))}
          </CreatorCard>

          <div className="flex flex-wrap gap-3">
            <CreatorActionLink to={ROUTES.creatorPublish(id)}>Lanjut ke publikasi</CreatorActionLink>
            <CreatorActionLink to={link(ROUTES.creatorResults(id))} variant="secondary">Lihat hasil</CreatorActionLink>
          </div>
        </div>
      </StateView>

    </Shell>
  );
}

/* ---------------- Publikasi ---------------- */

export function PublishPage({ id }: { id: string }) {
  const notify = useToast();
  const { revision, session } = useStore();
  void revision;
  const survey = findSurvey(id);
  const canManage = canManageAs(session, survey);
  const { state, link } = useScreenState('creator-publish');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [publishBlockers, setPublishBlockers] = useState<string[]>([]);
  const [publishedToken, setPublishedToken] = useState<string | null>(null);
  const draft = draftVersionFor(id);
  const hasDraft = Boolean(draft);
  const published = publishedVersionFor(id);
  // SEC-10: token tautan umum tidak lagi ada di bootstrap. Keberadaan tautan aktif versi terbit dibaca
  // dari baris tautannya; tokennya dicetak ulang di halaman pembagian.
  const hasShareLink = Boolean(
    allPublicLinks().find((item) => item.survey_id === id && item.version_id === published?.id && item.status === 'active'),
  );
  const version = draft ?? editorVersionFor(id);
  const items = version ? questionsFor(version.id) : [];
  const duplicateCodes = items
    .map((item) => item.code.trim().toUpperCase())
    .filter((code, index, list) => code !== '' && list.indexOf(code) !== index);
  const emptyLabels = items.filter((item) => item.label.trim() === '');
  const badOptions = items.filter((item) => {
    const options = optionsFor(item.id);
    if (item.type === 'short_text') return options.length > 0;
    return options.length < 2 || options.some((option) => option.label.trim() === '');
  });
  const blockers = [
    ...(survey?.title.trim() ? [] : ['Judul survei wajib diisi.']),
    ...(survey?.purpose.trim() ? [] : ['Tujuan survei wajib diisi.']),
    ...(items.length > 0 ? [] : ['Minimal satu pertanyaan diperlukan.']),
    ...(duplicateCodes.length > 0 ? [`Kode item duplikat: ${[...new Set(duplicateCodes)].join(', ')}.`] : []),
    ...(emptyLabels.length > 0 ? [`Label kosong pada: ${emptyLabels.map((item) => item.code).join(', ')}.`] : []),
    ...(badOptions.length > 0 ? [`Opsi belum lengkap pada: ${badOptions.map((item) => item.code).join(', ')}.`] : []),
  ];
  const blocking = !hasDraft || blockers.length > 0 || state === 'closed' || state === 'permission-denied' || state === 'error' || state === 'loading';
  const validationRows = [
    { key: 'metadata', check: 'Judul dan tujuan', ok: Boolean(survey?.title.trim() && survey.purpose.trim()), result: survey?.title.trim() && survey.purpose.trim() ? 'Lengkap' : 'Belum lengkap' },
    { key: 'items', check: 'Jumlah item', ok: items.length > 0, result: `${items.length} item` },
    { key: 'codes', check: 'Kode unik per versi', ok: duplicateCodes.length === 0, result: duplicateCodes.length === 0 ? 'Unik' : 'Duplikat' },
    { key: 'labels', check: 'Label tiap item', ok: emptyLabels.length === 0, result: emptyLabels.length === 0 ? 'Lengkap' : 'Ada yang kosong' },
    { key: 'options', check: 'Opsi pilihan', ok: badOptions.length === 0, result: badOptions.length === 0 ? 'Lengkap' : 'Perlu diperbaiki' },
  ];
  const validationColumns: ColumnDef<(typeof validationRows)[number]>[] = [
    { accessorKey: 'check', header: 'Pemeriksaan', enableHiding: false },
    {
      accessorKey: 'result',
      header: 'Hasil',
      cell: ({ row }) => row.original.key === 'items'
        ? row.original.result
        : <UiBadge variant={row.original.ok ? 'success' : 'danger'}>{row.original.result}</UiBadge>,
    },
  ];

  if (!survey || !canManage) {
    return (
      <Shell kind="creator" title="Publikasi versi" subtitle={inaccessibleSurveySubtitle(survey)}>
        <MissingSurvey />
      </Shell>
    );
  }

  return (
    <Shell kind="creator" title="Publikasi versi" subtitle="Terbitkan versi tetap dan bagikan tautan kepada responden.">
      <StateView
        routeId="creator-publish"
        state={state}
        permissionDetail="Publikasi hanya dapat dilakukan pemilik atau admin organisasi survei."
      >
        <div className="flex flex-col gap-5">

          <SurveyNav id={id} />

          {state === 'success' && (
            <SuccessBanner title="Versi diterbitkan">
              Tautan responden siap dibagikan.
              <div className="mt-2"><CreatorActionLink to={ROUTES.creatorShare(id)} variant="secondary">Kelola tautan</CreatorActionLink></div>
            </SuccessBanner>
          )}
          {!hasDraft && (
            <CreatorBanner tone="info" title="Tidak ada draf untuk diterbitkan">
              Semua versi sudah terbit atau ditutup. Buat draf baru dari editor sebelum menerbitkan versi berikutnya.
            </CreatorBanner>
          )}
          {blockers.length > 0 && <ValidationSummary items={blockers} />}
          {publishBlockers.length > 0 && <ValidationSummary items={publishBlockers} />}
          {state === 'validation' && blockers.length === 0 && (
            <ValidationSummary items={['Pemeriksaan manual diminta. Periksa kembali seluruh item sebelum menerbitkan.']} />
          )}

          <CreatorCard className="flex flex-col gap-4">
            <CreatorSectionTitle>Pemeriksaan sebelum terbit</CreatorSectionTitle>
            <DataTable
              columns={validationColumns}
              data={validationRows}
              caption="Pemeriksaan kesiapan versi sebelum diterbitkan"
              emptyMessage="Belum ada pemeriksaan."
              compact
            />
          {state === 'closed' && <CreatorBanner tone="warning" title="Versi ini ditutup">Publikasi baru memerlukan draf versi berikutnya.</CreatorBanner>}
          {publishError && <CreatorBanner tone="danger" title="Publikasi gagal">{publishError}</CreatorBanner>}
          </CreatorCard>

          <CreatorCard className="flex flex-col gap-3">
            <CheckboxField
              id="konfirmasi-terbit"
              label="Saya memahami bahwa perubahan isi setelah terbit memerlukan versi baru."
              checked={confirm}
              onChange={setConfirm}
              disabled={!hasDraft || Boolean(publishedToken)}
            />
            <div className="flex flex-wrap gap-3">
              <CreatorButton disabled={!confirm || blocking || busy || Boolean(publishedToken)} loading={busy} onClick={() => {
                setBusy(true);
                setPublishError(null);
                setPublishBlockers([]);
                void publishVersion(id)
                  .then((token) => {
                    if (!token) {
                      notify('Tidak ada draf yang dapat diterbitkan.', 'danger');
                      return;
                    }
                    setPublishedToken(token);
                    rememberPublicLinkToken(id, token);
                    notify('Versi diterbitkan dan tautan dibuat.');
                  })
                  .catch((error: unknown) => {
                    const message = error instanceof Error ? error.message : 'Versi gagal diterbitkan.';
                    if (error instanceof ApiError) {
                      const details = error.details as { errors?: unknown } | undefined;
                      if (Array.isArray(details?.errors)) {
                        setPublishBlockers(details.errors.filter((item): item is string => typeof item === 'string'));
                      }
                    }
                    setPublishError(message);
                    notify(message, 'danger');
                  })
                  .finally(() => setBusy(false));
              }}>
                {publishedToken ? 'Versi sudah diterbitkan' : hasDraft ? 'Terbitkan versi' : 'Tidak ada draf'}
              </CreatorButton>
              <CreatorActionLink to={ROUTES.creatorEdit(id)} variant="secondary">Kembali ke editor</CreatorActionLink>
              <CreatorActionLink to={link(ROUTES.creatorShare(id))} variant="secondary" disabled={!hasShareLink && !published} disabledReason="Terbitkan satu versi terlebih dahulu">
                Kelola tautan
              </CreatorActionLink>
            </div>
            <p className="text-caption text-ink-muted">
              {session ? `Diterbitkan oleh ${session.name}. ` : ''}Perubahan isi setelah terbit memerlukan versi baru.
            </p>
            {publishedToken && (
              <CreatorBanner tone="success" title="Tautan responden">
                <PlainLink to={ROUTES.respondentIntro(publishedToken)}>{absoluteRespondentUrl(publishedToken)}</PlainLink>
                <div className="mt-2 flex flex-wrap gap-2">
                  <CreatorButton
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      const url = absoluteRespondentUrl(publishedToken);
                      void navigator.clipboard.writeText(url)
                        .then(() => notify('Tautan disalin ke papan klip.'))
                        .catch(() => notify(`Salin tautan: ${url}`, 'info'));
                    }}
                  >
                    Salin tautan
                  </CreatorButton>
                  <CreatorActionLink to={ROUTES.creatorShare(id)} variant="secondary">Buka halaman pembagian</CreatorActionLink>
                </div>
              </CreatorBanner>
            )}
            {!publishedToken && hasShareLink && (
              <CreatorBanner tone="info" title="Tautan umum sudah ada">
                Token tautan umum disimpan sebagai hash dan tidak ditampilkan lagi di sini. Tampilkan token baru dari halaman pembagian.
                <div className="mt-2"><CreatorActionLink to={ROUTES.creatorShare(id)} variant="secondary">Buka halaman pembagian</CreatorActionLink></div>
              </CreatorBanner>
            )}
          </CreatorCard>
        </div>
      </StateView>

    </Shell>
  );
}
