'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'runeicons-react/icons/ArrowLeft';
import { Check } from 'runeicons-react/icons/Check';
import { Eye } from 'runeicons-react/icons/Eye';
import { X } from 'runeicons-react/icons/X';
import { Button } from '../components/ui/button';
import { Checkbox } from '../components/ui/checkbox';
import { DialogFooter } from '../components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../components/ui/dropdown-menu';
import { Input } from '../components/ui/input';
import { Textarea } from '../components/ui/textarea';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../components/ui/tooltip';
import { withIconClass } from '../components/rune-icon';
import { useToast } from '../components/Toast';
import { SurveySectionHeader, groupQuestionsBySection } from '../components/survey-render';
import { SURVEY_BANNER_CLASS, SurveyImageFigure } from '../components/SurveyImage';
import { RespondentIdentity } from '../components/RespondentIdentity';
import { QuestionField, RespondentFormHeading, RespondentIntroPreview } from './Respondent';
import { CREATOR_MENU_OPEN, CREATOR_PRESS, CreatorActionLink, CreatorBanner, CreatorButton, CreatorConfirmDialog, CreatorFormDialog, IconActionLink } from './creator-ui';
import { ApiError, managerSurveyImageUrl, previewSurveyChange, type SurveyPayload } from '../lib/api';
import type { ApplyServerChange } from '../lib/draft-session';
import { draftVersionFor, editorVersionFor, findSurvey, optionsFor, publishedVersionFor, questionsFor, surveyImages, versionsFor } from '../lib/fixtures/surveys';
import { absoluteRespondentUrl, readPublicLinkToken, rememberPublicLinkToken } from '../lib/public-link-token';
import { canonicalPublicLink } from '../lib/public-links';
import { useNavigationGuard } from '../lib/navigation-guard';
import { ROUTES, privacyRouteForOrganization } from '../lib/routes';
import { StateLink } from '../lib/state';
import { allPublicLinks, archiveSurvey, canDuplicateAs, canManageAs, closeVersion, duplicateVersion, publishVersion, surveyNoticeOf, surveyProfileOf, useStore } from '../lib/store';
import { SURVEY_FIELD_LIMIT } from '../lib/survey-field-limits';
import type { IdentityFields } from '../lib/respondent-identity';
import { cn } from '../lib/utils';
import type { QuestionType, SurveyVersion } from '../lib/types';
import { formatCount } from '../lib/summary';

const EyeIcon = withIconClass(Eye);
const CheckIcon = withIconClass(Check);
const XIcon = withIconClass(X);
const BackIcon = withIconClass(ArrowLeft);

export const QUESTION_TYPE_CONFIG = {
  likert: {
    label: 'Skala',
    choice: true,
    optionAlign: 'center',
    defaultOptions: ['', '', '', '', ''],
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

export const TYPE_OPTIONS: Array<{ value: QuestionType; label: string }> = (Object.keys(QUESTION_TYPE_CONFIG) as QuestionType[])
  .map((value) => ({ value, label: QUESTION_TYPE_CONFIG[value].label }));

export interface EditOption { key: string; label: string; value: number | null }
export interface EditQuestion {
  key: string;
  code: string;
  copiedFromCode?: string;
  type: QuestionType;
  required: boolean;
  section: string;
  section_key?: string;
  label: string;
  hint: string;
  dimension_code: string;
  direction: string | null;
  options: EditOption[];
}
export interface EditDraft extends IdentityFields { title: string; purpose: string; object_label: string; instructions: string; questions: EditQuestion[] }
export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict';
export type SurveyWorkspaceTab = 'susun' | 'share' | 'results';

type VersionChipVersion = Pick<SurveyVersion, 'id' | 'number' | 'status'>;

export function versionChipsFor(published: VersionChipVersion | null | undefined, editor: VersionChipVersion | null | undefined): string[] {
  const chips: string[] = [];
  if (published?.status === 'published') chips.push(`Terbit v${published.number}`);
  if (editor?.status === 'draft' && editor.id !== published?.id) chips.push(`Draf v${editor.number}`);
  return chips;
}

/** Pill status versi (Terbit/Draf) — dipakai chrome workspace dan kanvas editor Susun. */
export function VersionChipPills({ chips, className }: { chips: string[]; className?: string }) {
  return (
    <div className={cn('flex items-center gap-1', className)} data-survey-workspace="version-chips">
      {chips.map((chip) => {
        const published = chip.startsWith('Terbit');
        return (
          <span key={chip} className={cn('inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-caption font-bold', published ? 'border-success/30 bg-success-soft text-success-text' : 'border-analytic-text/30 bg-warning-soft text-analytic-text')}>
            <span aria-hidden="true" className={cn('size-1.5 rounded-full', published ? 'bg-success-fill' : 'bg-analytic-icon')} />
            {chip}
          </span>
        );
      })}
    </div>
  );
}

export function loadDraft(surveyId: string): EditDraft {
  const survey = findSurvey(surveyId);
  const version = editorVersionFor(surveyId);
  return {
    title: survey?.title ?? '',
    purpose: survey?.purpose ?? '',
    object_label: survey?.object_label ?? '',
    instructions: survey?.instructions ?? '',
    identity_gender_enabled: version?.identity_gender_enabled ?? false,
    identity_age_enabled: version?.identity_age_enabled ?? false,
    ...(version?.identity_schema ? { identity_schema: version.identity_schema } : {}),
    questions: version ? questionsFor(version.id).map((question) => ({
      key: `q-${question.id}`,
      code: question.code,
      type: question.type,
      required: question.required,
      section: question.section,
      section_key: question.section_key,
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
    identity_gender_enabled: draft.identity_gender_enabled,
    identity_age_enabled: draft.identity_age_enabled,
    ...(draft.identity_schema ? { identity_schema: draft.identity_schema } : {}),
    base_updated_at: baseUpdatedAt,
    questions: draft.questions.map((question) => ({
      code: question.code,
      ...(!question.code && question.copiedFromCode && { copied_from_code: question.copiedFromCode }),
      type: question.type,
      required: question.required,
      section: question.section || 'Bagian 1',
      section_key: question.section_key,
      label: question.label,
      hint: question.hint.trim() || null,
      group_code: null,
      dimension_code: question.dimension_code.trim() || null,
      direction: question.direction,
      options: QUESTION_TYPE_CONFIG[question.type].choice ? question.options.map((option) => ({ label: option.label, value: question.type === 'single_choice' ? option.value : option.value ?? 0 })) : [],
    })),
  };
}

export function draftProblems(draft: EditDraft): string[] {
  const problems: string[] = [];
  if (!draft.title.trim()) problems.push('Judul survei wajib diisi.');
  if (!draft.purpose.trim()) problems.push('Tujuan survei wajib diisi.');
  if (draft.questions.length === 0) problems.push('Minimal satu pertanyaan diperlukan.');
  const duplicateCodes = draft.questions
    .map((question) => question.code.trim().toUpperCase())
    .filter((code, index, list) => code !== '' && list.indexOf(code) !== index);
  if (duplicateCodes.length > 0) problems.push(`Kode item duplikat: ${[...new Set(duplicateCodes)].join(', ')}.`);
  draft.questions.forEach((question, index) => {
    const item = `Pertanyaan ${index + 1}`;
    if (!question.label.trim()) problems.push(`${item}: label wajib diisi.`);
    if (QUESTION_TYPE_CONFIG[question.type].choice) {
      if (question.options.length < 2) problems.push(`${item}: minimal dua opsi.`);
      if (question.type !== 'likert') question.options.forEach((option) => { if (!option.label.trim()) problems.push(`${item}: semua label opsi wajib diisi.`); });
      const labels = new Set<string>();
      const duplicate = question.options.some((option) => {
        const normalized = option.label.trim().toLowerCase();
        if (!normalized) return false;
        if (labels.has(normalized)) return true;
        labels.add(normalized);
        return false;
      });
      if (duplicate) problems.push(`${item}: label opsi kembar tidak boleh diulang.`);
    }
  });
  return problems;
}

export function PreviewCanvas({ draft, surveyId, initialStep = 'intro' }: { draft: EditDraft; surveyId?: string; initialStep?: 'intro' | 'form' }) {
  const [step, setStep] = useState<'intro' | 'form'>(initialStep);
  const survey = surveyId ? findSurvey(surveyId) : undefined;
  const profile = surveyId ? surveyProfileOf(surveyId) : undefined;
  const notice = surveyId ? surveyNoticeOf(surveyId) : undefined;
  const editorVersion = surveyId ? editorVersionFor(surveyId) : undefined;
  const versionImages = surveyImages.filter((image) => image.version_id === editorVersion?.id);
  const imageFor = (ownerType: 'question' | 'section' | 'survey', ownerKey: string | undefined) => ownerKey ? versionImages.find((image) => image.owner_type === ownerType && image.owner_key === ownerKey) : undefined;
  const banner = imageFor('survey', 'banner');
  const renderBanner = banner && surveyId ? <SurveyImageFigure image={banner} src={managerSurveyImageUrl(surveyId, banner.id)} className={SURVEY_BANNER_CLASS} fallbackAlt="Banner survei" priority /> : null;

  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-5">
      <div role="group" aria-label="Langkah pratinjau" className="grid grid-cols-2 gap-1 rounded-lg border border-n200 bg-n50 p-1">
        {([
          ['intro', 'Pengantar'],
          ['form', 'Formulir'],
        ] as const).map(([key, label]) => (
          <Button
            key={key}
            type="button"
            variant={step === key ? 'secondary' : 'ghost'}
            aria-pressed={step === key}
            className={cn('min-h-11', CREATOR_PRESS)}
            onClick={() => setStep(key)}
          >
            {label}
          </Button>
        ))}
      </div>

      {step === 'intro' ? (
        notice && survey ? (
          <div role="group" aria-label="Pratinjau pengantar responden" className="flex flex-col gap-5 sm:gap-6">
            {renderBanner}
            <RespondentIntroPreview
              title={draft.title || survey.title}
              purpose={draft.purpose}
              organizer={profile?.organization_name ?? null}
              organizationScoped={Boolean(survey.organization_id)}
              objectLabel={draft.object_label}
              notice={notice}
              contact={profile?.data_request_contact ?? null}
              guardianRequired={survey.consent_required === 'wajib_upload'}
              privacyHref={survey.organization_id ? privacyRouteForOrganization(survey.organization_id) : ROUTES.privacy}
              identity={draft}
            />
          </div>
        ) : (
          <CreatorBanner tone="warning" title="Pemberitahuan belum tersedia">
            Data pemberitahuan penggunaan data survei ini belum termuat. Muat ulang halaman sebelum memeriksa langkah pengantar.
          </CreatorBanner>
        )
      ) : (
        <>
          {renderBanner}
          <RespondentFormHeading title={draft.title || 'Tanpa judul'} instructions={draft.instructions} />
          <RespondentIdentity id="preview-respondent" fields={draft} />
          {groupQuestionsBySection(draft.questions).map((section, sectionIndex) => (
            <section key={section.key} className="flex flex-col gap-4">
              <SurveySectionHeader index={sectionIndex + 1} name={section.name} />
              {(() => { const image = imageFor('section', section.questions[0]?.section_key); return image && surveyId ? <SurveyImageFigure image={image} src={managerSurveyImageUrl(surveyId, image.id)} className="max-h-72 w-auto" /> : null; })()}
              {section.questions.map((question) => {
                const order = draft.questions.indexOf(question) + 1;
                const image = imageFor('question', question.code);
                return (
                  <QuestionField
                    key={question.key}
                    token="preview"
                    q={{ ...question, id: `preview-${question.key}`, label: question.label || 'Pertanyaan tanpa label', order, section_key: question.section_key ?? section.key, group_code: null, option_ids: [] }}
                    value={{ optionId: null, text: '' }}
                    highlightEmpty={false}
                    options={question.options.map((option) => ({ id: option.key, label: option.label, value: option.value }))}
                    image={image}
                    imageSrc={image && surveyId ? managerSurveyImageUrl(surveyId, image.id) : undefined}
                    preview
                  />
                );
              })}
            </section>
          ))}
        </>
      )}
    </div>
  );
}

function WorkspaceTabLink({ to, active, children }: { to: string; active: boolean; children: string }) {
  return (
    <span data-survey-workspace="tab" className="contents">
      <StateLink
        to={to}
        ariaCurrent={active ? 'page' : undefined}
        className={cn(
          '-mb-px inline-flex h-[52px] shrink-0 items-center border-b-[3px] border-transparent px-3 text-body-sm font-bold text-n600 no-underline transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
          active && 'border-action text-action',
        )}
      >
        {children}
      </StateLink>
    </span>
  );
}

export function SurveyWorkspaceTabs({ id, activeTab }: { id: string; activeTab?: SurveyWorkspaceTab }) {
  const { revision, session } = useStore();
  void revision;
  const survey = findSurvey(id);
  const canManage = canManageAs(session, survey);
  const links = canManage
    ? [
        { key: 'susun' as const, to: ROUTES.creatorSusun(id), label: 'Susun' },
        { key: 'share' as const, to: ROUTES.creatorShare(id), label: 'Bagikan' },
        { key: 'results' as const, to: ROUTES.creatorResults(id), label: 'Hasil' },
      ]
    : [{ key: 'results' as const, to: ROUTES.creatorResults(id), label: 'Hasil' }];
  return (
    <nav aria-label="Navigasi survei" data-survey-workspace="tabs" className="flex h-[52px] items-stretch gap-1 overflow-x-auto overflow-y-hidden border-b border-n200">
      {links.map((link) => <WorkspaceTabLink key={link.key} to={link.to} active={activeTab === link.key}>{link.label}</WorkspaceTabLink>)}
    </nav>
  );
}

function saveIndicator(saveState: SaveState): { text: string; dotClass: string } {
  return {
    text: saveState === 'saving' ? 'Menyimpan…' : saveState === 'dirty' ? 'Belum disimpan' : saveState === 'conflict' ? 'Konflik' : saveState === 'error' ? 'Gagal menyimpan' : 'Tersimpan',
    dotClass: saveState === 'saving' || saveState === 'dirty' ? 'bg-action-subtle' : saveState === 'conflict' || saveState === 'error' ? 'bg-danger' : 'bg-success',
  };
}

export function PublishChecklist({ problems }: { problems: string[] }) {
  if (problems.length === 0) return <ul className="mt-2 flex flex-col gap-2 text-body-sm"><li className="flex items-center gap-2 text-success"><CheckIcon className="size-4" /> Siap diterbitkan</li></ul>;
  return (
    <div className="mt-2">
      <p className="text-body-sm font-bold text-ink">{problems.length} masalah perlu diperbaiki</p>
      <ul className="mt-2 flex max-h-56 flex-col gap-2 overflow-y-auto pe-1 text-body-sm">
        {problems.map((problem) => <li key={problem} className="flex items-start gap-2 text-danger"><XIcon className="mt-0.5 size-4" /> {problem}</li>)}
      </ul>
    </div>
  );
}

export function publishSubmitDisabled(publishInfo: { errors: string[]; affected: number; changed: boolean } | null, problemCount: number, acknowledged: boolean): boolean {
  if (!publishInfo) return true;
  const errorCount = publishInfo.errors.length || problemCount;
  return errorCount > 0 || Boolean(publishInfo.changed && publishInfo.affected > 0 && !acknowledged);
}

/** Hasil terbit: tautan yang bisa langsung disalin, atau penjelasan bahwa tautan lama tetap berlaku. */
export function PublishedLinkResult({ id, freshToken }: { id: string; freshToken: string }) {
  const canonical = canonicalPublicLink({
    links: allPublicLinks().filter((link) => link.survey_id === id),
    versions: versionsFor(id),
    survey: findSurvey(id),
    latestPublishedVersion: publishedVersionFor(id),
    stored: readPublicLinkToken(id),
  });
  // Server hanya mengirim token saat tautan baru dibuat; terbit ulang memakai tautan yang sudah ada.
  const token = freshToken || canonical?.token;
  if (token) {
    return (
      <>
        <CreatorBanner tone="success" title="Siap dibagikan">Bagikan tautan responden berikut.</CreatorBanner>
        <Input readOnly value={absoluteRespondentUrl(token)} aria-label="Tautan responden" onFocus={(event) => event.target.select()} />
      </>
    );
  }
  return (
    <CreatorBanner tone="success" title="Versi baru sudah berlaku">
      {canonical
        ? 'Tautan yang sudah Anda bagikan tetap berlaku dan membuka versi terbaru. Kelola tautan di tab Bagikan.'
        : 'Belum ada tautan umum yang aktif. Kelola tautan dan undangan di tab Bagikan.'}
    </CreatorBanner>
  );
}

export function SurveyWorkspaceChrome({
  id,
  activeTab,
  draft,
  onTitleChange,
  saveState = 'saved',
  persist,
  getBaseUpdatedAt,
  applyServerChange = (task) => task(),
}: {
  id: string;
  activeTab?: SurveyWorkspaceTab;
  draft?: EditDraft;
  onTitleChange?: (value: string) => void;
  saveState?: SaveState;
  persist?: () => Promise<boolean>;
  getBaseUpdatedAt?: () => string | null;
  /** Editor yang terbuka menjalankan perubahan server bergantian dengan autosave dan mencatat penanda waktunya. */
  applyServerChange?: ApplyServerChange;
}) {
  const router = useRouter();
  const navigationGuard = useNavigationGuard();
  const { revision, session } = useStore();
  void revision;
  const notify = useToast();
  const survey = findSurvey(id);
  const canManage = canManageAs(session, survey);
  const canDuplicate = canDuplicateAs(session, survey);
  const effectiveDraft = draft ?? loadDraft(id);
  const published = publishedVersionFor(id);
  const draftVersion = draftVersionFor(id);
  const versionChips = versionChipsFor(published, editorVersionFor(id));
  const problems = draftProblems(effectiveDraft);
  const indicator = saveIndicator(saveState);
  const [previewOpen, setPreviewOpen] = useState(false);
  const previewTriggerRef = useRef<HTMLButtonElement>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [publishInfo, setPublishInfo] = useState<{ errors: string[]; affected: number; changed: boolean } | null>(null);
  const [publishToken, setPublishToken] = useState<string | null>(null);
  const [surveyAction, setSurveyAction] = useState<'close' | 'archive' | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  if (!survey) return null;

  async function openPublish() {
    setPublishOpen(true);
    setAcknowledged(false);
    setPublishToken(null);
    setPublishInfo(null);
    const errors = draftProblems(effectiveDraft);
    try {
      const preview = await previewSurveyChange(id, payloadFor(effectiveDraft, getBaseUpdatedAt?.() ?? survey?.updated_at ?? null));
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
    if (persist) {
      const saved = await persist();
      if (!saved) {
        notify('Simpan draf terlebih dahulu sebelum menerbitkan.', 'danger');
        return;
      }
    }
    setPublishing(true);
    try {
      const { token } = await applyServerChange(() => publishVersion(id));
      if (token) rememberPublicLinkToken(id, token);
      setPublishToken(token ?? '');
      notify('Versi baru berhasil diterbitkan.');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Versi gagal diterbitkan.', 'danger');
    } finally {
      setPublishing(false);
    }
  }

  async function confirmSurveyAction() {
    if (!surveyAction) return;
    setActionBusy(true);
    try {
      if (surveyAction === 'close') {
        await applyServerChange(() => closeVersion(id));
        notify('Survei berhasil ditutup.');
      } else {
        await applyServerChange(() => archiveSurvey(id));
        notify('Survei berhasil diarsipkan.');
      }
      setSurveyAction(null);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Aksi survei gagal dijalankan.', 'danger');
    } finally {
      setActionBusy(false);
    }
  }

  const publishDisabled = !canManage || !draftVersion;
  const publishDisabledReason = !canManage ? 'Hanya pembuat survei atau admin organisasinya yang dapat menerbitkan.' : 'Tidak ada draf untuk diterbitkan.';
  const publishLabel = published ? 'Terbitkan perubahan' : 'Terbitkan';
  const navigateWorkspace = (href: string) => {
    if (navigationGuard?.navigate) navigationGuard.navigate(href);
    else router.push(href);
  };
  const duplicateWorkspace = () => {
    void (async () => {
      if (persist) {
        const saved = await persist();
        if (!saved) {
          notify('Simpan draf terlebih dahulu sebelum menduplikat survei.', 'danger');
          return;
        }
      }
      try {
        const next = await duplicateVersion(id);
        navigateWorkspace(ROUTES.creatorSusun(next));
      } catch (error: unknown) {
        notify(error instanceof Error ? error.message : 'Survei gagal diduplikat.', 'danger');
      }
    })();
  };

  return (
    <TooltipProvider>
      <div data-survey-workspace="chrome" className="sticky top-0 z-20 bg-canvas [@media(max-height:500px)]:static">
        <div className="w-full">
          <div data-survey-workspace="header" className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2">
            <IconActionLink to={ROUTES.creator} label="Kembali ke daftar survei" icon={BackIcon} className="-ms-2 shrink-0" />
            <div className="min-w-28 flex-1 sm:max-w-md" data-survey-workspace="title">
              {onTitleChange ? (
                <Textarea
                  rows={1}
                  value={effectiveDraft.title}
                  maxLength={SURVEY_FIELD_LIMIT.title}
                  aria-label="Judul survei di bilah atas"
                  onChange={(event) => onTitleChange(event.target.value)}
                  className="block min-h-10 resize-none wrap-break-word border-transparent bg-transparent px-2 text-body font-bold shadow-none [field-sizing:content] focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-body"
                />
              ) : (
                <span title={effectiveDraft.title || 'Tanpa judul'} className="block min-h-10 wrap-break-word px-2 py-2 text-body font-bold text-ink">{effectiveDraft.title || 'Tanpa judul'}</span>
              )}
            </div>
            {activeTab !== 'susun' ? <VersionChipPills chips={versionChips} className="h-10" /> : null}
            <div className="ms-auto flex min-h-10 min-w-0 max-w-full items-center gap-1.5" data-survey-workspace="actions">
              <div role="status" aria-live="polite" data-survey-workspace="save-indicator" className="flex w-28 min-w-0 items-center gap-1.5 whitespace-nowrap text-caption text-ink-muted">
                <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', indicator.dotClass)} />
                <span className="truncate">{indicator.text}</span>
              </div>
              {canManage && (
                <>
                  <Tooltip>
                    <TooltipTrigger asChild>
                    <Button ref={previewTriggerRef} variant="outline" size="icon" className={CREATOR_PRESS} aria-label="Pratinjau tampilan responden" onClick={() => setPreviewOpen(true)}>
                        <EyeIcon className="size-4" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Pratinjau responden</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <CreatorButton
                        data-survey-workspace="publish-button"
                        aria-disabled={publishDisabled || undefined}
                        className={publishDisabled ? 'cursor-not-allowed opacity-50' : undefined}
                        onClick={(event) => {
                          if (publishDisabled) {
                            event.preventDefault();
                            return;
                          }
                          void openPublish();
                        }}
                      >
                        <span className="sm:hidden">Terbitkan</span>
                        <span className="hidden sm:inline">{publishLabel}</span>
                      </CreatorButton>
                    </TooltipTrigger>
                    <TooltipContent>{publishDisabled ? publishDisabledReason : publishLabel}</TooltipContent>
                  </Tooltip>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild><Button variant="outline" size="icon" className={cn(CREATOR_MENU_OPEN, CREATOR_PRESS)} aria-label="Menu survei">⋯</Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => navigateWorkspace(ROUTES.creatorSettings(id))}>Pengaturan</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => navigateWorkspace(ROUTES.creatorHistory(id))}>Riwayat versi</DropdownMenuItem>
                      {canDuplicate && <DropdownMenuItem onSelect={duplicateWorkspace}>Duplikat survei</DropdownMenuItem>}
                      {survey.status === 'published' && <DropdownMenuItem onSelect={() => setSurveyAction('close')}>Tutup survei</DropdownMenuItem>}
                      {survey.status !== 'archived' && <DropdownMenuItem onSelect={() => setSurveyAction('archive')}>Arsipkan</DropdownMenuItem>}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </>
              )}
            </div>
          </div>
          <SurveyWorkspaceTabs id={id} activeTab={activeTab} />
        </div>
      </div>

      <CreatorConfirmDialog
        open={surveyAction !== null}
        title={surveyAction === 'close' ? 'Tutup survei ini?' : 'Arsipkan survei ini?'}
        detail={surveyAction === 'close'
          ? 'Versi aktif tidak lagi menerima respons. Versi yang sudah ditutup tidak dapat dibuka kembali.'
          : 'Survei disembunyikan dari daftar bawaan dan semua tautan umumnya ditutup. Undangan yang belum terpakai ikut mati dan tidak hidup lagi saat survei diterbitkan ulang. Riwayat, respons, dan versi tetap tersimpan.'}
        confirmLabel={surveyAction === 'close' ? 'Tutup survei' : 'Arsipkan survei'}
        busy={actionBusy}
        onClose={() => setSurveyAction(null)}
        onConfirm={() => void confirmSurveyAction()}
      />

      <CreatorFormDialog
        open={previewOpen}
        title="Pratinjau responden"
        description="Tampilan ini memakai struktur yang sama dengan formulir responden."
        onClose={() => setPreviewOpen(false)}
        onCloseAutoFocus={(event) => {
          if (!previewTriggerRef.current) return;
          event.preventDefault();
          previewTriggerRef.current.focus();
        }}
        className="w-[calc(100%-2rem)] grid-cols-1 grid-rows-[auto_minmax(0,1fr)] overflow-visible sm:max-w-3xl"
      >
        <div className="min-w-0 overflow-y-auto overscroll-contain">
          <PreviewCanvas draft={effectiveDraft} surveyId={id} />
        </div>
      </CreatorFormDialog>

      <CreatorFormDialog open={publishOpen} title={publishToken !== null ? 'Versi baru terbit' : published ? 'Terbitkan perubahan' : 'Terbitkan survei'} description={publishToken !== null ? 'Survei siap menerima respons.' : 'Penerbitan membuat versi baru yang dapat dibagikan kepada responden.'} onClose={() => setPublishOpen(false)} className="sm:max-w-xl">
        {publishToken !== null ? (
          <div className="flex flex-col gap-4">
            <PublishedLinkResult id={id} freshToken={publishToken} />
            <DialogFooter><CreatorActionLink to={ROUTES.creatorShare(id)}>Buka Bagikan</CreatorActionLink><CreatorButton variant="secondary" onClick={() => setPublishOpen(false)}>Selesai</CreatorButton></DialogFooter>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div><h3 className="text-body font-bold text-ink">Checklist kesiapan</h3>
              <PublishChecklist problems={publishInfo?.errors.length ? publishInfo.errors : problems} />
            </div>
            {publishInfo?.changed && publishInfo.affected > 0 && <CreatorBanner tone="warning" title="Perubahan survei memengaruhi respons lama">{formatCount(publishInfo.affected)} respons pada versi sebelumnya tidak sepenuhnya sebanding dengan versi baru.</CreatorBanner>}
            {publishInfo?.changed && publishInfo.affected > 0 && <label className="flex min-h-11 items-center gap-2 text-body-sm"><Checkbox checked={acknowledged} onCheckedChange={(value) => setAcknowledged(value === true)} />Saya memahami dampak perubahan ini.</label>}
            <DialogFooter>
              <CreatorButton variant="secondary" onClick={() => setPublishOpen(false)}>Batal</CreatorButton>
              <CreatorButton loading={publishing} disabled={publishSubmitDisabled(publishInfo, problems.length, acknowledged)} onClick={() => void doPublish()}>Terbitkan</CreatorButton>
            </DialogFooter>
          </div>
        )}
      </CreatorFormDialog>
    </TooltipProvider>
  );
}
