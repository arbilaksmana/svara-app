import type {
  AccessGrant,
  Account,
  AccountStatus,
  ConsentRequired,
  OrgAuditRow,
  OrgGuardianEvidence,
  OrgInvitation,
  OrgMember,
  OrgNoticeInput,
  OrgNoticeVersion,
  OrgProfile,
  OrganizationSummary,
  OrganizationType,
  PlatformProfile,
  AuditLog,
  DeploymentProfile,
  IntegrationEvent,
  IntegrationTokenCredential,
  Invitation,
  Notice,
  PublicLink,
  PublicOrgPrivacy,
  Question,
  QuestionOption,
  Survey,
  SurveyImage,
  SurveyNotice,
  SurveyProfile,
  SurveyVersion,
} from './types';
import type { IdentityFields, RespondentIdentityPayload } from './respondent-identity';
import type { IdentitySchema, IdentityValues } from '../../server/identity-schema';
import type { ImportProposal, ImportUploadKind } from '../../server/import-instrument/types';
import type { ImportReview, ImportReviewAction, ImportReviewInput } from '../../server/import-review-model';
import {
  demoCreateConsent,
  demoPublicContext,
  demoPublicForm,
  demoSubmitResponse,
  isDemoSurveyToken,
} from './demo-survey';

interface ApiErrorBody {
  error?: string;
  code?: string;
  details?: unknown;
  reason?: string;
}

export class ApiError extends Error {
  status: number;
  code: string;
  details: unknown;
  reason?: string;

  constructor(status: number, body: ApiErrorBody) {
    super(body.error ?? 'Permintaan tidak dapat diselesaikan.');
    this.status = status;
    this.code = body.code ?? `http_${status}`;
    this.details = body.details;
    this.reason = body.reason;
  }
}

/** Event terbaru yang dilampirkan server pada kegagalan retry yang tetap mengubah attempts/status. */
export function integrationEventFromApiError(error: unknown): IntegrationEvent | null {
  if (!(error instanceof ApiError) || !error.details || typeof error.details !== 'object') return null;
  const event = (error.details as { event?: unknown }).event;
  if (!event || typeof event !== 'object') return null;
  const row = event as Partial<IntegrationEvent>;
  return typeof row.id === 'string' && typeof row.event_id === 'string' && typeof row.status === 'string'
    ? (row as IntegrationEvent)
    : null;
}

interface CallOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  rawBody?: Blob | string;
  /** Lanjutkan pengiriman walau halaman ditutup; hanya berlaku bila isinya di bawah batas browser. */
  outlivesPage?: boolean;
}

/** Browser menolak `keepalive` bila total isinya melebihi 64 KB. */
const KEEPALIVE_MAX_BYTES = 64 * 1024;

/** Event browser saat server menolak workspace karena sandi provisioned belum dirotasi. */
export const PASSWORD_CHANGE_REQUIRED_EVENT = 'svara:password-change-required';

function emitPasswordChangeRequired(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(PASSWORD_CHANGE_REQUIRED_EVENT));
  }
}

async function request(path: string, options: CallOptions = {}): Promise<unknown> {
  if (process.env.NEXT_PUBLIC_UI_MOCK === '1') {
    // Data preview hanya untuk pengembangan, jadi tidak ikut berkas yang diunduh pengguna.
    const { mockResponse } = await import('./mock-preview');
    const mocked = mockResponse(path, options.method ?? 'GET');
    if (mocked !== null) return mocked;
  }
  const headers = new Headers(options.headers);
  headers.set('Accept', 'application/json');
  headers.set('X-Svara-Client', 'web');
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');
  if (options.rawBody !== undefined) headers.set('Content-Type', 'application/octet-stream');
  const json = options.body === undefined ? undefined : JSON.stringify(options.body);
  const keepalive = options.outlivesPage === true && json !== undefined && new TextEncoder().encode(json).length < KEEPALIVE_MAX_BYTES;
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method: options.method ?? 'GET',
      credentials: 'same-origin',
      headers,
      body: options.rawBody ?? json,
      keepalive,
    });
  } catch {
    throw new ApiError(0, { code: 'network_error', error: 'Server tidak dapat dijangkau. Periksa koneksi lalu coba lagi.' });
  }
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const body = payload && typeof payload === 'object' ? (payload as ApiErrorBody) : {};
    const error = new ApiError(response.status, body);
    if (error.code === 'password_change_required') emitPasswordChangeRequired();
    throw error;
  }
  return payload;
}

async function call<T>(path: string, options: CallOptions = {}): Promise<T> {
  const payload = await request(path, options);
  if (payload && typeof payload === 'object' && 'data' in payload) {
    return (payload as { data: T }).data;
  }
  return payload as T;
}

export interface BootstrapData {
  account: (Account & { email: string }) | null;
  profiles: DeploymentProfile[];
  notices: Notice[];
  surveys: Survey[];
  surveyProfiles: Record<string, SurveyProfile>;
  /** Notice per survei dari sumber kebijakan yang sama dengan halaman publik (opsional pada payload lama). */
  surveyNotices?: Record<string, SurveyNotice | null>;
  versions: SurveyVersion[];
  questions: Array<Question & { ord?: number }>;
  options: QuestionOption[];
  images?: SurveyImage[];
  /** SEC-10: undangan tidak membawa token; token hanya ada pada respons penerbitan. */
  invitations: Array<Invitation & { token?: string | null; token_hash?: string }>;
  /** SEC-10: `token`/`url` kosong dan `token_hash` tidak dikirim; token hanya dari respons penerbitan. */
  publicLinks: Array<PublicLink & { token?: string | null; url?: string | null; token_hash?: string }>;
  assignments: Array<{ id: string; survey_id: string; version_id: string; label: string; participant_ref: string }>;
  settings: Record<string, { allowResults: boolean; allowIndividual: boolean; consentRequired: ConsentRequired; responseNotifications?: boolean }>;
  grants: AccessGrant[];
  accounts: Account[];
  organizations: OrganizationSummary[];
  auditLogs: AuditLog[];
  integrationEvents: IntegrationEvent[];
  integrationEventsNextCursor?: string | null;
  integrationEventsHasMore?: boolean;
  dataRequests: Array<Record<string, unknown>>;
  serverTime: string;
}

export interface AuthConfig {
  googleSignInEnabled: boolean;
}

export async function getAuthConfig(): Promise<AuthConfig> {
  return call<AuthConfig>('/auth/config');
}

export async function bootstrap(): Promise<BootstrapData> {
  return call<BootstrapData>('/bootstrap');
}

/** Akun dari cookie sesi saja, tanpa data bootstrap. Tetap berdiri sendiri saat bootstrap gagal. */
export interface IntegrationEventPage {
  events: IntegrationEvent[];
  next_cursor: string | null;
  has_more: boolean;
}

export async function fetchIntegrationEvents(cursor?: string): Promise<IntegrationEventPage> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  return call<IntegrationEventPage>(`/admin/integration${query}`);
}

export interface IntegrationTokenIssueInput {
  consumer: string;
  organization_id: string | null;
  survey_id: string | null;
  expires_at: string | null;
}

export async function fetchIntegrationTokens(): Promise<{ tokens: IntegrationTokenCredential[] }> {
  return call<{ tokens: IntegrationTokenCredential[] }>('/admin/integration/tokens');
}

/** Token mentah hanya ada pada respons ini; jangan menyimpannya di store atau mengirimnya ulang. */
export async function issueIntegrationToken(
  input: IntegrationTokenIssueInput,
): Promise<{ credential: IntegrationTokenCredential; token: string }> {
  return call<{ credential: IntegrationTokenCredential; token: string }>('/admin/integration/tokens', {
    method: 'POST',
    body: input,
  });
}

export async function revokeIntegrationToken(
  id: string,
): Promise<{ ok: boolean; credential: IntegrationTokenCredential }> {
  return call<{ ok: boolean; credential: IntegrationTokenCredential }>(
    `/admin/integration/tokens/${encodeURIComponent(id)}/revoke`,
    { method: 'POST' },
  );
}

/** Menghapus baris token yang sudah dicabut; server menolak (409) token yang masih aktif. */
export async function deleteIntegrationToken(id: string): Promise<{ ok: boolean; id: string }> {
  return call<{ ok: boolean; id: string }>(`/admin/integration/tokens/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function me(): Promise<{ account: (Account & { email: string }) | null }> {
  return call<{ account: (Account & { email: string }) | null }>('/auth/me');
}

export async function login(email: string, password: string): Promise<{ account: Account & { email: string } }> {
  const result = await call<{ account: Account & { email: string } }>('/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  // Login tetap berhasil untuk akun provisioned; bootstrap berikutnya pasti ditolak server,
  // jadi dialog wajib dibuka sejak respons login tanpa menunggu galat pertama workspace.
  if (result.account.password_change_required === true) emitPasswordChangeRequired();
  return result;
}

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
  acceptTerms: boolean;
  invite_code?: string;
}

export async function register(input: RegisterInput): Promise<{ account: Account & { email: string } }> {
  return call<{ account: Account & { email: string } }>('/auth/register', {
    method: 'POST',
    body: input,
  });
}

export async function logout(): Promise<void> {
  await call('/auth/logout', { method: 'POST' });
}

/** Ganti sandi mandiri; server mencabut semua sesi lain dan mempertahankan sesi yang dipakai. */
export async function changePassword(input: { current_password: string; new_password: string }): Promise<{ ok: boolean }> {
  return call<{ ok: boolean }>('/auth/change-password', { method: 'POST', body: input });
}

export async function redeemOrganizationInvite(code: string): Promise<{ account: Account & { email: string } }> {
  return call<{ account: Account & { email: string } }>('/auth/organization-invite/redeem', {
    method: 'POST',
    body: { code },
  });
}

export interface CreateOrganizationSelfServiceInput {
  name: string;
  type: OrganizationType;
}

/** Creator tanpa organisasi membuat organisasi baru dan menjadi admin organisasinya. */
export async function createOrganizationSelfService(
  input: CreateOrganizationSelfServiceInput,
): Promise<{ account: Account & { email: string } }> {
  return call<{ account: Account & { email: string } }>('/auth/organization/create', {
    method: 'POST',
    body: input,
  });
}

export async function dismissInviteOnboarding(): Promise<{ account: Account & { email: string } }> {
  return call<{ account: Account & { email: string } }>('/auth/organization-invite/dismiss', {
    method: 'POST',
  });
}


async function authRequest<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const headers = new Headers({ Accept: 'application/json', 'Content-Type': 'application/json', 'X-Svara-Client': 'web' });
  let response: Response;
  try {
    response = await fetch(`/api/auth${path}`, { method: 'POST', credentials: 'same-origin', headers, body: JSON.stringify(body) });
  } catch {
    throw new ApiError(0, { code: 'network_error', error: 'Server tidak dapat dijangkau. Periksa koneksi lalu coba lagi.' });
  }
  const payload = await response.json().catch(() => null) as { error?: string; message?: string; code?: string } | null;
  if (!response.ok) {
    throw new ApiError(response.status, {
      code: payload?.code ?? `http_${response.status}`,
      error: payload?.error ?? payload?.message ?? 'Permintaan autentikasi tidak dapat diselesaikan.',
    });
  }
  return payload as T;
}

/**
 * Memulai OAuth Google; Better Auth mengembalikan URL persetujuan yang kemudian diikuti browser.
 * Memakai `callbackURL: '/'` (bukan `newUserCallbackURL`) agar gerbang root `src/app/page.tsx`
 * menentukan tujuan secara seragam dari status akun terbaru di DB: creator baru/lama tanpa
 * organisasi dan belum dismiss ke `/onboarding`, selain itu ke `homeForRole` (termasuk org_admin/admin).
 *
 * `next` dibawa sebagai query pada `/` agar gerbang root dapat meneruskannya ke
 * postLoginDestination; validasi keamanan tetap terjadi di sisi konsumsi lewat safeLoginNext,
 * jadi nilai mentah tidak berbahaya di sini.
 */
export function googleSignInCallbackUrl(next?: string | null): string {
  const trimmed = next?.trim();
  return trimmed ? `/?next=${encodeURIComponent(trimmed)}` : '/';
}

/** Better Auth menerima callback relatif same-origin; kegagalan OAuth kembali ke login dengan next yang sama. */
export function googleSignInErrorCallbackUrl(next?: string | null): string {
  const trimmed = next?.trim();
  return `/auth/login${trimmed ? `?next=${encodeURIComponent(trimmed)}` : ''}`;
}

export async function beginGoogleSignIn(next?: string | null): Promise<void> {
  const effectiveNext = next ?? new URLSearchParams(window.location.search).get('next');
  const result = await authRequest<{ url?: string }>('/sign-in/social', {
    provider: 'google',
    callbackURL: googleSignInCallbackUrl(effectiveNext),
    errorCallbackURL: googleSignInErrorCallbackUrl(effectiveNext),
  });
  if (!result.url) throw new ApiError(500, { code: 'oauth_unavailable', error: 'Login Google belum tersedia.' });
  window.location.assign(result.url);
}

export async function requestPasswordReset(email: string): Promise<{ status?: boolean; message?: string }> {
  return authRequest('/request-password-reset', { email, redirectTo: '/auth/reset-password' });
}

export async function resetPassword(token: string, newPassword: string): Promise<{ status?: boolean }> {
  return authRequest('/reset-password', { token, newPassword });
}

export async function resendVerificationEmail(email: string): Promise<{ status?: boolean; message?: string }> {
  return authRequest('/send-verification-email', { email, callbackURL: '/auth/login?verified=1' });
}

/** Penanda waktu survei sebelum dan sesudah satu perubahan, dibaca server di bawah kunci yang sama. */
export interface ServerRevision {
  previous_updated_at: string;
  updated_at: string;
}

/** Balasan perubahan yang memajukan penanda waktu survei. */
export interface SurveyChange extends SurveyDetail {
  revision?: ServerRevision;
}

export interface SurveyDetail {
  survey: Survey;
  versions: SurveyVersion[];
  questions: Array<Question & { options: QuestionOption[] }>;
  images?: SurveyImage[];
  profile: SurveyProfile;
}

export async function getSurvey(id: string): Promise<SurveyDetail> {
  return call<SurveyDetail>(`/surveys/${encodeURIComponent(id)}`);
}

export interface QuestionPayload {
  code: string;
  copied_from_code?: string;
  type: Question['type'];
  required: boolean;
  section: string;
  section_key?: string;
  label: string;
  hint: string | null;
  group_code: string | null;
  dimension_code: string | null;
  direction: string | null;
  options: Array<{ label: string; value: number | null }>;
}

export interface SurveyPayload extends Partial<IdentityFields> {
  title: string;
  purpose: string;
  object_label: string;
  instructions: string;
  /** Stempel versi yang menjadi dasar edit; server menolak 409 bila survei sudah berubah. */
  base_updated_at?: string | null;
  questions: QuestionPayload[];
}

export type SurveyScope = 'individual' | 'organization';

const NEW_DRAFT_IDENTITY: IdentitySchema = {
  builtins: { name: 'required', email: 'hidden', age: 'hidden', gender: 'hidden' },
  custom: [],
};

export async function createSurvey(title: string, ownerScope?: SurveyScope): Promise<SurveyDetail> {
  return call<SurveyDetail>('/surveys', {
    method: 'POST', body: { title, owner_scope: ownerScope, identity_schema: NEW_DRAFT_IDENTITY },
  });
}

export function proposeSurveyImport(kind: ImportUploadKind, source: Blob | string): Promise<ImportProposal> {
  return call(`/survey-import/proposal/${kind}`, { method: 'POST', rawBody: source });
}

export function createImportedDraft(ownerScope: SurveyScope, proposal: ImportProposal, importReview: ImportReviewInput): Promise<SurveyDetail> {
  const { title, purpose, object_label, instructions, identityName } = proposal;
  const questions = proposal.questions.map(({ label, hint, required, section, type, options }) => ({
    label, hint, required, section, type, options: type === 'short_text' ? [] : options,
  }));
  return call('/surveys/import-draft', {
    method: 'POST',
    body: {
      title, purpose, object_label, instructions, questions, owner_scope: ownerScope, confirmed: true, import_review: importReview,
      ...(identityName && { identity_schema: { builtins: { name: identityName, email: 'hidden', age: 'hidden', gender: 'hidden' }, custom: [] } }),
    },
  });
}

export function getSurveyImportReview(id: string): Promise<ImportReview | null> {
  return call(`/surveys/${encodeURIComponent(id)}/import-review`);
}

export function updateSurveyImportReview(id: string, change: ImportReviewAction): Promise<ImportReview | null> {
  return call(`/surveys/${encodeURIComponent(id)}/import-review`, { method: 'PATCH', body: change });
}

export interface InstrumentChange {
  changed: boolean;
  affectedResponses: number;
}

export interface SurveySaveResult extends SurveyChange {
  instrumentChange: InstrumentChange;
  importReviewChanged?: boolean;
}

export async function previewSurveyChange(id: string, payload: SurveyPayload): Promise<Pick<SurveySaveResult, 'instrumentChange'>> {
  return call<Pick<SurveySaveResult, 'instrumentChange'>>(`/surveys/${encodeURIComponent(id)}?preview=true`, { method: 'PUT', body: payload });
}

export async function saveSurvey(id: string, payload: SurveyPayload): Promise<SurveySaveResult> {
  return call<SurveySaveResult>(`/surveys/${encodeURIComponent(id)}`, { method: 'PUT', body: payload, outlivesPage: true });
}

/**
 * `tokenPending: true` berarti tautan umum sudah ada dan tokennya tidak dapat dibaca balik (SEC-10);
 * UI meminta `printPublicLinkToken` untuk menerbitkan token baru.
 */
export interface PublishResult {
  version: SurveyVersion;
  publicLink: { token: string | null; url: string | null; tokenPending: boolean };
  detail: SurveyChange;
}

export async function publishSurvey(id: string): Promise<PublishResult> {
  return call<PublishResult>(`/surveys/${encodeURIComponent(id)}/publish`, { method: 'POST' });
}

export async function duplicateSurvey(id: string): Promise<SurveyDetail> {
  return call<SurveyDetail>(`/surveys/${encodeURIComponent(id)}/duplicate`, { method: 'POST' });
}

export async function deleteSurvey(id: string): Promise<void> {
  await call(`/surveys/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function restoreSurvey(id: string): Promise<SurveyDetail> {
  return call<SurveyDetail>(`/surveys/${encodeURIComponent(id)}/restore`, { method: 'POST' });
}

export async function restoreVersion(id: string, versionId: string): Promise<SurveyDetail> {
  return call<SurveyDetail>(`/surveys/${encodeURIComponent(id)}/versions/${encodeURIComponent(versionId)}/restore`, { method: 'POST' });
}

export async function closeSurvey(id: string): Promise<SurveyChange> {
  return call<SurveyChange>(`/surveys/${encodeURIComponent(id)}/close`, { method: 'POST' });
}

export async function archiveSurvey(id: string): Promise<SurveyChange> {
  return call<SurveyChange>(`/surveys/${encodeURIComponent(id)}/archive`, { method: 'POST' });
}

export async function createInvitation(
  id: string,
  label: string,
  expiresAt: string,
  recipientEmail?: string,
): Promise<{ invitation: Invitation; token: string; url: string }> {
  return call<{ invitation: Invitation; token: string; url: string }>(
    `/surveys/${encodeURIComponent(id)}/invitations`,
    { method: 'POST', body: { label, expires_at: expiresAt, recipient_email: recipientEmail?.trim() || undefined } },
  );
}

/** SEC-10: cetak ulang token tautan umum satu survei; token hanya keluar pada respons ini. */
export async function printPublicLinkToken(id: string): Promise<{ id: string; token: string; url: string }> {
  return call<{ id: string; token: string; url: string }>(`/surveys/${encodeURIComponent(id)}/public-link/token`, {
    method: 'POST',
  });
}

export async function revokeInvitation(id: string): Promise<void> {
  await call(`/invitations/${encodeURIComponent(id)}/revoke`, { method: 'POST' });
}

/** Tanpa `expiresAt`, undangan baru memakai batas waktu undangan lama. */
export async function reissueInvitation(id: string, expiresAt?: string): Promise<{ invitation: Invitation; token: string; url: string }> {
  return call<{ invitation: Invitation; token: string; url: string }>(`/invitations/${encodeURIComponent(id)}/reissue`, {
    method: 'POST',
    body: expiresAt ? { expires_at: expiresAt } : undefined,
  });
}

export async function saveSettings(
  id: string,
  allowResults: boolean,
  allowIndividual: boolean,
  consentRequired: ConsentRequired,
  responseNotifications = true,
): Promise<void> {
  await call(`/surveys/${encodeURIComponent(id)}/settings`, {
    method: 'PUT',
    body: { allowResults, allowIndividual, consent_required: consentRequired, responseNotifications },
  });
}

export interface SurveyImageUploadInput {
  owner_type: 'question' | 'survey';
  owner_key: string;
  alt_text?: string | null;
  file_base64: string;
}

export async function uploadSurveyImage(id: string, input: SurveyImageUploadInput): Promise<{ image_id: string; detail: SurveyChange }> {
  return call<{ image_id: string; detail: SurveyChange }>(`/surveys/${encodeURIComponent(id)}/images`, { method: 'POST', body: input });
}

export async function deleteSurveyImage(id: string, imageId: string): Promise<SurveyChange> {
  return call<SurveyChange>(`/surveys/${encodeURIComponent(id)}/images/${encodeURIComponent(imageId)}`, { method: 'DELETE' });
}

export function managerSurveyImageUrl(surveyId: string, imageId: string): string {
  return `/api/v1/surveys/${encodeURIComponent(surveyId)}/images/${encodeURIComponent(imageId)}/file`;
}

export function publicSurveyImageUrl(token: string, imageId: string): string {
  if (isDemoSurveyToken(token)) return '/scene-edu.webp';
  return `/api/v1/public/surveys/${encodeURIComponent(token)}/images/${encodeURIComponent(imageId)}`;
}

export interface SummaryOption {
  option_id: string;
  label: string;
  value: number | null;
  count: number;
  legacy?: boolean;
}

export interface SummaryItem {
  question_id: string;
  code: string;
  section: string;
  label: string;
  type: Question['type'];
  required: boolean;
  answered: number;
  skipped: number;
  total: number;
  options: SummaryOption[];
  free_text_count: number;
}

export interface VersionSummary {
  version_id: string;
  survey_id: string;
  number: number;
  status: string;
  /** NULL bila jumlah respons di bawah ambang k-anonim (SEC-16). */
  total: number | null;
  /** Dipertahankan demi kompatibilitas; selalu null sejak penghapusan ambang (keputusan owner 2026-12-06). */
  fewer_than: number | null;
  items: SummaryItem[];
}

export interface CombinedSummaryItem extends SummaryItem {
  present_in: number[];
  changed: boolean;
  changed_at: string | null;
}

export interface AllVersionsSummary {
  scope: 'all';
  survey_id: string;
  total: number | null;
  versions: Array<{ version_id: string; number: number; status: string; total: number | null }>;
  items: CombinedSummaryItem[];
}

export type SummaryResult = VersionSummary | AllVersionsSummary;

export function isAllVersionsSummary(summary: SummaryResult | null): summary is AllVersionsSummary {
  return Boolean(summary && 'scope' in summary && summary.scope === 'all');
}

export async function getSummary(id: string, versionId?: string): Promise<SummaryResult> {
  const query = versionId ? `?version=${encodeURIComponent(versionId)}` : '';
  return call<SummaryResult>(`/surveys/${encodeURIComponent(id)}/summary${query}`);
}

export interface ResponseAnswer {
  question_code: string;
  option_id: string | null;
  value: number | string | null;
  text: string | null;
  skipped: boolean;
}

export interface IndividualResponse {
  id: string;
  respondent_id: string;
  respondent_email: string | null;
  respondent_name: string | null;
  respondent_gender: string | null;
  respondent_age: number | null;
  respondent_custom?: IdentityValues;
  submitted_at: string;
  collection_mode: string;
  identity_source: string;
  version_id?: string;
  version_number?: number;
  answers: ResponseAnswer[];
}

export interface ResponsesPage {
  data: IndividualResponse[];
  pagination: { total: number; limit: number; offset: number };
}

export async function getResponses(
  id: string,
  options: { limit?: number; offset?: number; version?: string } = {},
): Promise<ResponsesPage> {
  const params = new URLSearchParams();
  if (options.version) params.set('version', options.version);
  if (options.limit !== undefined) params.set('limit', String(options.limit));
  if (options.offset !== undefined) params.set('offset', String(options.offset));
  const query = params.toString();
  const payload = await request(`/surveys/${encodeURIComponent(id)}/responses${query ? `?${query}` : ''}`);
  if (payload && typeof payload === 'object' && 'data' in payload) {
    const envelope = payload as { data: IndividualResponse[]; pagination?: { total: number; limit: number; offset: number } };
    const rows = Array.isArray(envelope.data) ? envelope.data : [];
    return {
      data: rows,
      pagination: envelope.pagination ?? { total: rows.length, limit: rows.length, offset: 0 },
    };
  }
  const rows = Array.isArray(payload) ? payload as IndividualResponse[] : [];
  return { data: rows, pagination: { total: rows.length, limit: rows.length, offset: 0 } };
}

export type ExcelExportFormat = 'xlsx_general' | 'xlsx';

/**
 * KP-03/BF-07: ekspor individual mewajibkan recipient+purpose
 * (diteruskan lewat header `X-Export-*`, bukan URL, agar tidak tercatat di log akses). Kodebook tidak
 * mengirim keduanya.
 */
export async function downloadExport(
  id: string,
  format: 'csv' | 'codebook' | ExcelExportFormat,
  context?: { recipient: string; purpose: string },
  versionId?: string,
): Promise<{ blob: Blob; filename: string }> {
  const headers: Record<string, string> = { 'X-Svara-Client': 'web' };
  if (format !== 'codebook' && context) {
    headers['X-Export-Recipient'] = context.recipient;
    headers['X-Export-Purpose'] = context.purpose;
  }
  let response: Response;
  try {
    response = await fetch(
      `/api/v1/surveys/${encodeURIComponent(id)}/export?${versionId ? `version=${encodeURIComponent(versionId)}&` : ''}format=${format}`,
      { credentials: 'same-origin', headers },
    );
  } catch {
    throw new ApiError(0, { code: 'network_error', error: 'Server tidak dapat dijangkau.' });
  }
  if (!response.ok) {
    const payload: unknown = await response.json().catch(() => null);
    const body = payload && typeof payload === 'object' ? (payload as ApiErrorBody) : {};
    if (format !== 'csv' && format !== 'codebook' && (typeof body.error !== 'string' || !body.error.trim())) {
      body.error = 'Coba unduh kembali. Jika masih gagal, hubungi administrator.';
    }
    throw new ApiError(response.status, body);
  }
  const disposition = response.headers.get('content-disposition') ?? '';
  const match = /filename="([^"]+)"/.exec(disposition);
  const extension = format === 'codebook' ? 'md' : format === 'csv' ? 'csv' : 'xlsx';
  return { blob: await response.blob(), filename: match?.[1] ?? `ekspor-${id}.${extension}` };
}

export interface AdminGrantInput {
  survey_id: string | null;
  can_read_individual: boolean;
  can_export: boolean;
  can_read_free_text: boolean;
  purpose: string | null;
  expires_at: string | null;
}

export async function adminSaveGrants(accountId: string, grants: AdminGrantInput[]): Promise<void> {
  await call(`/admin/grants/${encodeURIComponent(accountId)}`, { method: 'PUT', body: { grants } });
}

/** Replace atomik lintas akun: satu akun invalid membatalkan seluruh batch di server. */
export async function adminSaveGrantsBulk(grants: Array<AdminGrantInput & { account_id: string }>): Promise<void> {
  await call('/admin/grants', { method: 'PUT', body: { grants } });
}

export async function adminRetryEvent(id: string): Promise<{ ok: boolean; status: string; event: IntegrationEvent | null }> {
  return call(`/admin/integration/${encodeURIComponent(id)}/retry`, { method: 'POST' });
}

/** Rentang agregat grafik respons: hari ini (per jam), 7/30 hari (per hari), 6 bulan (per bulan). */
export type ChartRange = 'today' | '7d' | '30d' | '6m';

export interface AdminStats {
  accounts: number;
  surveys: number;
  responses: number;
  pendingRequests: number;
  /**
   * Deret agregat respons sesuai rentang terpilih; periode kosong bernilai 0.
   * Kunci 'YYYY-MM-DDTHH' (today), 'YYYY-MM-DD' (7d/30d), atau 'YYYY-MM' (6m).
   */
  chart: Array<{ point: string; responses: number }>;
  perCreator: Array<{ id: string; display_name: string; email?: string | null; surveys: number; responses: number }>;
  perSurvey: Array<{ id: string; title: string; owner: string; versions: number; responses: number }>;
  /** Event integrasi terbaru untuk kartu log di ringkasan; urut terbaru lebih dulu. */
  recentEvents: IntegrationEvent[];
}


export type DataRequestStatus = 'pending' | 'in_progress' | 'handled' | 'rejected';

export interface DataRequest {
  id: string;
  type: string;
  contact: string;
  note: string | null;
  status: DataRequestStatus;
  outcome_note: string | null;
  handled_by: string | null;
  created_at: string;
  updated_at: string;
  /** Jejak balasan (migrasi 016); NULL pada baris yang belum pernah ditandai dengan kanal balasan. */
  response_channel?: string | null;
  responded_by?: string | null;
  responded_at?: string | null;
  organization_id?: string | null;
}

export interface DataRequestSubmission {
  id: string;
  type: string;
  status: DataRequestStatus;
  created_at: string;
  /** Plaintext hanya muncul sekali pada respons submit; server menyimpan hash-nya. */
  tracking_code: string;
  message: string;
}

export interface PublicOrganization {
  id: string;
  name: string;
}

export interface DataRequestTracking {
  type: string;
  status: DataRequestStatus;
  created_at: string;
}

export async function submitDataRequest(input: {
  type: string;
  contact: string;
  note?: string;
  organization_id?: string | null;
}): Promise<DataRequestSubmission> {
  return call<DataRequestSubmission>('/data-requests', { method: 'POST', body: input });
}

export async function trackDataRequest(code: string): Promise<DataRequestTracking> {
  return call<DataRequestTracking>(`/data-requests/track/${encodeURIComponent(code)}`);
}

export async function getPublicOrganizations(): Promise<PublicOrganization[]> {
  return call<PublicOrganization[]>('/public/organizations');
}

export async function getDataRequests(): Promise<DataRequest[]> {
  return call<DataRequest[]>('/admin/data-requests');
}

export async function getOrgDataRequests(): Promise<DataRequest[]> {
  return call<DataRequest[]>('/org/data-requests');
}

export interface OrgPendingCounts {
  evidencePending: number;
  dataRequestsPending: number;
}

export const ORG_PENDING_EVENT = 'svara:org-pending-changed';

function signalOrgPendingChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(ORG_PENDING_EVENT));
}

export async function updateOrgDataRequest(id: string, input: DataRequestUpdate): Promise<DataRequest> {
  const result = await call<DataRequest>(`/org/data-requests/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: input,
  });
  signalOrgPendingChanged();
  return result;
}

export async function getOrgPendingCounts(): Promise<OrgPendingCounts> {
  return call<OrgPendingCounts>('/org/pending-counts');
}

/** Server menolak status `handled` tanpa `response_channel` (422 `response_evidence_required`). */
export type DataRequestUpdate =
  | { status: 'handled'; outcome_note: string; response_channel: string }
  | { status: Exclude<DataRequestStatus, 'handled'>; outcome_note: string };

export interface DataRequestUpdated {
  ok: boolean;
  status: DataRequestStatus;
  responded_at: string | null;
  response_channel: string | null;
  /** Status `rejected`: true bila email pemberitahuan masuk antrean, false bila kontak bukan email atau antrean gagal. */
  rejection_notified?: boolean;
}

export async function updateDataRequest(id: string, input: DataRequestUpdate): Promise<DataRequestUpdated> {
  return call<DataRequestUpdated>(`/admin/data-requests/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: input,
  });
}

export async function adminStats(range: ChartRange = '30d'): Promise<AdminStats> {
  return call<AdminStats>(`/admin/stats?range=${range}`);
}

/** Statistik lingkup organisasi sesi; tidak memuat data organisasi lain. */
export interface OrgStats {
  surveys: number;
  published: number;
  drafts: number;
  responses: number;
  /** Akun aktif yang terikat organisasi sesi. */
  members: number;
  /** Persetujuan yang menunggu tinjauan operator (status bukti `self_attested`). */
  evidencePending: number;
  /** Deret agregat respons lingkup organisasi, kunci sama dengan `AdminStats.chart`. */
  chart: Array<{ point: string; responses: number }>;
  perSurvey: Array<{ id: string; title: string; status: string; responses: number }>;
}

export async function orgStats(range: ChartRange = '30d'): Promise<OrgStats> {
  return call<OrgStats>(`/org/stats?range=${range}`);
}

export interface PublicContextData {
  kind: 'public' | 'invitation';
  isPublicLink: boolean;
  state: 'active' | 'closed' | 'expired' | 'revoked' | 'used';
  canSubmit: boolean;
  guardianRequired: boolean;
  retryOnly?: true;
  survey: Pick<Survey, 'title' | 'purpose' | 'object_label' | 'instructions' | 'organization_id'>;
  version: Pick<SurveyVersion, 'number' | 'notice_version'> & IdentityFields;
  /** Token buram versi yang dirender; wajib dikirim balik saat mencatat persetujuan. */
  consent_version: string;
  questions: Omit<Question, 'version_id'>[];
  options: QuestionOption[];
  images?: SurveyImage[];
  profile: DeploymentProfile;
  notice: Notice;
  invitation: Pick<Invitation, 'code' | 'status'> | null;
}

export interface PublicPolicyData {
  data_request_contact: string | null;
  effective_date: string;
  synthetic_placeholder: boolean;
}

/** Kontak pengendali tingkat deployment untuk halaman /privacy (tanpa konteks survei). */
export async function getPublicPolicy(): Promise<PublicPolicyData> {
  return call<PublicPolicyData>('/public/policy');
}

export async function publicContext(token: string): Promise<PublicContextData> {
  if (isDemoSurveyToken(token)) return demoPublicContext();
  return call<PublicContextData>(`/public/surveys/${encodeURIComponent(token)}`);
}

export interface PublicFormData extends PublicContextData {
  consent: {
    consent_id: string;
    notice_version: string;
    basis: string;
    guardian_evidence_status: string;
  };
}

export async function publicForm(token: string, consentId: string, view: 'form' | 'review', versionId?: string): Promise<PublicFormData> {
  if (isDemoSurveyToken(token)) return demoPublicForm(consentId);
  const versionQuery = versionId ? `&version_id=${encodeURIComponent(versionId)}` : '';
  return call<PublicFormData>(
    `/public/surveys/${encodeURIComponent(token)}/${view}?consent_id=${encodeURIComponent(consentId)}${versionQuery}`,
  );
}

export interface ConsentPayload {
  consent_id: string;
  respondent_click: boolean;
  basis: string;
  notice_version: string;
  guardian_evidence_status: 'not_required' | 'self_attested';
  guardian_evidence_ref: string | null;
  consent_version?: string;
}

export interface ConsentRecord {
  consent_id: string;
  notice_version: string;
  basis: string;
  guardian_evidence_status: string;
  recorded_at: string;
}

/**
 * Konversi berkas ke base64 untuk unggahan bukti pendukung. Server membatasi 5 MB dan
 * memeriksa isi berkas; fungsi ini hanya mengubah bentuk, bukan memvalidasi.
 */
export async function fileToBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const chunk = 0x8000;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}

export async function createConsent(
  token: string,
  versionId: string,
  guardianEvidenceRef: string | null,
  guardianEvidenceFile: File | null = null,
): Promise<ConsentRecord> {
  if (isDemoSurveyToken(token)) return demoCreateConsent();
  const body: Record<string, unknown> = {
    version_id: versionId,
    respondent_click: true,
    eligibility: true,
    guardian_evidence_ref: guardianEvidenceRef ?? undefined,
  };
  if (guardianEvidenceFile) {
    body.guardian_evidence_file = await fileToBase64(guardianEvidenceFile);
    body.guardian_evidence_name = guardianEvidenceFile.name;
    if (guardianEvidenceFile.type) body.guardian_evidence_mime = guardianEvidenceFile.type;
  }
  return call<ConsentRecord>(`/public/surveys/${encodeURIComponent(token)}/consent`, { method: 'POST', body });
}

export interface AnswerPayload {
  question_code: string;
  option_id?: string | null;
  text?: string | null;
}

export interface ReceiptData {
  response_id: string;
  survey_id: string;
  /** Judul versi yang dijawab. Kosong pada bukti yang tersimpan di browser sebelum rilis ini. */
  survey_title?: string;
  version_number: number;
  submitted_at: string;
  status: string;
  idempotency_key: string;
}

export async function submitResponse(
  token: string,
  idempotencyKey: string,
  consentId: string,
  answers: AnswerPayload[],
  identity: RespondentIdentityPayload,
  versionId?: string,
): Promise<ReceiptData> {
  if (isDemoSurveyToken(token)) return demoSubmitResponse(idempotencyKey);
  return call<ReceiptData>(`/public/surveys/${encodeURIComponent(token)}/responses`, {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: {
      consent_id: consentId,
      answers,
      ...(versionId ? { version_id: versionId } : {}),
      ...identity,
    },
  });
}

export async function getReceipt(token: string, responseId: string, idempotencyKey: string): Promise<ReceiptData> {
  if (isDemoSurveyToken(token)) return demoSubmitResponse(idempotencyKey, responseId);
  return call<ReceiptData>(
    `/public/surveys/${encodeURIComponent(token)}/receipt/${encodeURIComponent(responseId)}`,
    { headers: { 'Idempotency-Key': idempotencyKey } },
  );
}

/**
 * SEC-09/SEC-10: penukaran kode mengembalikan URL formulir bertoken panjang. ID undangan tetap
 * referensi internal dan tidak diterima sebagai jalur publik.
 */
export async function resolveInvitationCode(code: string): Promise<{ url: string }> {
  return call<{ url: string }>('/public/invitations/resolve', {
    method: 'POST',
    body: { code },
  });
}

export async function adminSaveAccount(
  id: string,
  patch: { role?: string; status?: string; organization_id?: string | null; display_name?: string; step_up_password?: string },
): Promise<void> {
  await call(`/admin/accounts/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch });
}

export interface NewOrganizationInput {
  name: string;
  organization_type: OrganizationSummary['organization_type'];
  admin: { display_name: string; email: string; password: string };
}

/** Onboarding: organisasi baru sekaligus admin pertamanya. */
export async function adminCreateOrganization(
  input: NewOrganizationInput,
): Promise<{ organization: OrganizationSummary; account: Account }> {
  return call<{ organization: OrganizationSummary; account: Account }>('/admin/organizations', {
    method: 'POST',
    body: input,
  });
}

/** Halaman organisasi: organisasi selalu ditentukan sesi server, bukan parameter klien. */
export async function getOrgProfile(): Promise<{ source: string; profile: OrgProfile; notices: OrgNoticeVersion[] }> {
  return call<{ source: string; profile: OrgProfile; notices: OrgNoticeVersion[] }>('/org/profile');
}

export type OrgProfileInput = Partial<
  Pick<
    OrgProfile,
    | 'organization_name'
    | 'organization_type'
    | 'policy_url'
    | 'terms_url'
    | 'retention_days'
    | 'data_request_contact'
    | 'notice_version'
  >
> & {
  cross_border_transfer?: boolean | null;
  /** BF-06: wajib true saat retention_days baru lebih pendek; server menolak 409 tanpa konfirmasi ini. */
  confirm_retention_shrink?: boolean;
};

export async function saveOrgProfile(input: OrgProfileInput): Promise<{ source: string; profile: OrgProfile }> {
  return call<{ source: string; profile: OrgProfile }>('/org/profile', { method: 'PUT', body: input });
}

export async function createOrgNotice(input: OrgNoticeInput): Promise<{ notice: OrgNoticeVersion }> {
  return call<{ notice: OrgNoticeVersion }>('/org/notices', { method: 'POST', body: input });
}

/** Teks dokumen privasi organisasi; PDF memakai uploadOrgPrivacyFile (raw, bukan JSON). */
export async function saveOrgPrivacyText(text: string): Promise<OrgProfile> {
  return (await call<{ profile: OrgProfile }>('/org/privacy', { method: 'PUT', body: { mode: 'text', text } })).profile;
}

export async function clearOrgPrivacy(): Promise<OrgProfile> {
  return (await call<{ profile: OrgProfile }>('/org/privacy', { method: 'PUT', body: { mode: 'clear' } })).profile;
}

/** Unggahan PDF mentah di route khusus sehingga tidak dibatasi parser JSON global 512 KB. */
export async function uploadOrgPrivacyFile(file: File): Promise<OrgProfile> {
  const response = await fetch(`/api/v1/org/privacy/file?file_name=${encodeURIComponent(file.name)}`, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { Accept: 'application/json', 'X-Svara-Client': 'web', 'Content-Type': 'application/pdf' },
    body: file,
  });
  const payload = await response.json().catch(() => null) as { data?: { profile?: OrgProfile }; error?: string; code?: string } | null;
  if (!response.ok) throw new ApiError(response.status, payload ?? {});
  const profile = payload?.data?.profile;
  if (!profile) throw new ApiError(response.status, { code: 'invalid_response', error: 'Respons unggahan tidak lengkap.' });
  return profile;
}

export function orgPrivacyFileUrl(): string {
  return '/api/v1/org/privacy/file';
}

export async function getPublicOrgPrivacy(orgId: string): Promise<PublicOrgPrivacy> {
  return call<PublicOrgPrivacy>(`/public/org-privacy/${encodeURIComponent(orgId)}`);
}

export function publicOrgPrivacyFileUrl(orgId: string): string {
  return `/api/v1/public/org-privacy/${encodeURIComponent(orgId)}/file`;
}

export async function getPlatformProfile(): Promise<PlatformProfile> {
  return (await call<{ profile: PlatformProfile }>('/admin/platform-profile')).profile;
}

export type PlatformProfileInput = Partial<
  Pick<
    PlatformProfile,
    'organization_name' | 'organization_type' | 'policy_url' | 'terms_url' | 'retention_days' | 'data_request_contact'
  >
> & { cross_border_transfer?: boolean | null };

export async function savePlatformProfile(input: PlatformProfileInput): Promise<PlatformProfile> {
  return (await call<{ profile: PlatformProfile }>('/admin/platform-profile', { method: 'PUT', body: input })).profile;
}

export async function getOrgMembers(): Promise<OrgMember[]> {
  return (await call<{ members: OrgMember[] }>('/org/members')).members;
}

export async function setOrgMemberStatus(id: string, status: AccountStatus): Promise<OrgMember> {
  return (await call<{ member: OrgMember }>(`/org/members/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: { status },
  })).member;
}

export async function promoteOrgMember(id: string): Promise<OrgMember> {
  return (await call<{ member: OrgMember }>(`/org/members/${encodeURIComponent(id)}/promote`, { method: 'POST' })).member;
}

export async function demoteOrgMember(id: string): Promise<OrgMember> {
  return (await call<{ member: OrgMember }>(`/org/members/${encodeURIComponent(id)}/demote`, { method: 'POST' })).member;
}

export async function removeOrgMember(id: string): Promise<OrgMember> {
  return (await call<{ member: OrgMember }>(`/org/members/${encodeURIComponent(id)}/remove`, { method: 'POST' })).member;
}

export async function inviteOrgMember(): Promise<OrgInvitation> {
  return (await call<{ invitation: OrgInvitation }>('/org/invitations', { method: 'POST' })).invitation;
}

export async function listOrgInvitations(): Promise<{ invitations: OrgInvitation[]; ttlDays: number }> {
  const result = await call<{ invitations: OrgInvitation[]; ttl_days: number }>('/org/invitations');
  return { invitations: result.invitations, ttlDays: result.ttl_days };
}

export async function revokeOrgInvitation(id: string): Promise<OrgInvitation> {
  return (await call<{ invitation: OrgInvitation }>(`/org/invitations/${encodeURIComponent(id)}`, { method: 'DELETE' }))
    .invitation;
}

export async function getOrgAudit(limit = 100): Promise<OrgAuditRow[]> {
  return (await call<{ rows: OrgAuditRow[] }>(`/org/audit?limit=${limit}`)).rows;
}

/** URL unduhan CSV log audit organisasi; tautan biasa agar cookie sesi ikut terkirim. */
export function orgAuditExportUrl(): string {
  return '/api/v1/org/audit/export';
}

/* ---------- Moderasi bukti pendukung (org_admin) ---------- */

export interface OrgEvidenceCounts {
  self_attested: number;
  verified: number;
  rejected: number;
  pending: number;
  all: number;
}

export interface OrgGuardianEvidenceList {
  evidence: OrgGuardianEvidence[];
  counts: OrgEvidenceCounts;
}

export async function listOrgGuardianEvidence(status = 'self_attested'): Promise<OrgGuardianEvidenceList> {
  return call<OrgGuardianEvidenceList>(
    `/org/guardian-evidence?status=${encodeURIComponent(status)}`,
  );
}

export async function reviewOrgGuardianEvidence(
  consentId: string,
  decision: 'verified' | 'rejected',
  note?: string,
): Promise<OrgGuardianEvidence> {
  const result = (await call<{ evidence: OrgGuardianEvidence }>(
    `/org/guardian-evidence/${encodeURIComponent(consentId)}`,
    { method: 'PATCH', body: { decision, note: note?.trim() || undefined } },
  )).evidence;
  signalOrgPendingChanged();
  return result;
}

/** Unduhan ber-sesi: route memeriksa org_admin dan lingkup organisasi sebelum menyajikan berkas. */
export function guardianEvidenceFileUrl(consentId: string): string {
  return `/api/v1/org/guardian-evidence/${encodeURIComponent(consentId)}/file`;
}

export function guardianEvidencePreviewUrl(consentId: string): string {
  return `${guardianEvidenceFileUrl(consentId)}?preview=1`;
}

/* ---------------- Hapus akun mandiri ---------------- */

export type AccountDeletionMode = 'delete_now' | 'export_first';

export interface AccountDeletionBlocker {
  organization_id: string;
  organization_name: string;
  surveys: number;
}

export interface AccountDeletionSummary {
  individual_surveys: number;
  organization_surveys: number;
  responses: number;
  can_delete: boolean;
  reason?: 'super_admin';
  blockers: AccountDeletionBlocker[];
}

export interface AccountDeletionRequestResult {
  request_id: string;
  email_masked: string;
  mode: AccountDeletionMode;
  expires_at: string;
  summary: AccountDeletionSummary;
}

export interface AccountDeletionPreview {
  email_masked: string;
  mode: AccountDeletionMode;
  expires_at: string;
  summary: AccountDeletionSummary;
}

export interface AccountDeletionResult {
  surveys_deleted: number;
  responses_deleted: number;
  surveys_reassigned: number;
  export_artifacts: number;
}

export async function getAccountDeletionSummary(): Promise<AccountDeletionSummary> {
  return call<AccountDeletionSummary>('/account/deletion/summary');
}

/**
 * Permintaan hapus akun tidak langsung menghapus: server mengirim tautan konfirmasi ke email akun.
 * Token mentah tidak pernah dikembalikan di respons ini.
 */
export async function requestAccountDeletion(input: {
  mode: AccountDeletionMode;
  current_password?: string;
}): Promise<AccountDeletionRequestResult> {
  return call<AccountDeletionRequestResult>('/account/deletion/request', {
    method: 'POST',
    body: {
      mode: input.mode,
      ...(input.current_password ? { current_password: input.current_password } : {}),
    },
  });
}

export async function previewAccountDeletion(token: string): Promise<AccountDeletionPreview> {
  return call<AccountDeletionPreview>(`/account/deletion/confirm?token=${encodeURIComponent(token)}`);
}

export async function confirmAccountDeletion(token: string): Promise<AccountDeletionResult> {
  return call<AccountDeletionResult>('/account/deletion/confirm', { method: 'POST', body: { token } });
}
