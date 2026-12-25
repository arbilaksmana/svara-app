import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import type { Response } from 'express';
import { all, get, nowIso, run, withTx } from '../db.ts';
import { clientIp, parseCookies, publicTokenShape, rateLimit, rateLimitRefund, secureCookie, type AuthedRequest } from '../security.ts';
import {
  ApiError,
  asString,
  auditPublic,
  fail,
  newId,
  noticeRowFor,
  pathParam,
  payloadHash,
  sendError,
  sha256Hex,
  versionTextFor,
} from '../http.ts';
import type { SurveyRow, SurveyText, VersionRow } from '../http.ts';
import {
  decodeGuardianEvidence,
  removeGuardianEvidence,
  writeGuardianEvidence,
  type GuardianEvidenceUpload,
} from '../guardian-evidence.ts';
import { orgPrivacyFileExists, orgPrivacyHash, readOrgPrivacyFile } from '../org-privacy.ts';
import { createDataRequest, normalizeTrackingCode, trackingCodeHash, validTrackingCodeShape } from '../data-requests.ts';
import { enqueueResponseNotification } from '../email-events.ts';
import { imagesForVersion, publicImageShape, type SurveyImageRow } from '../survey-images.ts';
import { objectStorage, pipeStoredObject } from '../storage.ts';
import { decryptLinkToken } from '../link-token-crypto.ts';
import { invitationCodeCandidates } from '../invitation-codes.ts';
import { respondentIdentityInput } from '../respondent-identity.ts';
import { legacyNamelessRetry, visibleIdentityFields } from '../identity-schema.ts';

type QuestionType = 'likert' | 'short_text' | 'single_choice';

interface LinkRow {
  id: string;
  survey_id: string;
  version_id: string;
  label: string;
  status: string;
  expires_at: string | null;
  closed_reason: string | null;
}

interface InvitationRow {
  id: string;
  assignment_id: string;
  survey_id: string;
  version_id: string;
  code: string;
  status: string;
  expires_at: string | null;
  used_at: string | null;
  revoked_at: string | null;
}

interface AssignmentRow {
  id: string;
  survey_id: string;
  version_id: string;
  label: string;
  participant_ref: string;
}

interface QuestionRow {
  id: string;
  version_id: string;
  code: string;
  ord: number;
  type: QuestionType;
  required: number;
  section: string;
  section_key: string;
  label: string;
  hint: string | null;
  group_code: string | null;
  dimension_code: string | null;
  direction: string | null;
  /** JSON hasil subquery instrumen; dipakai agar metadata gambar tidak menambah round-trip. */
  images_json?: string;
}

interface OptionRow {
  id: string;
  question_id: string;
  ord: number;
  label: string;
  value: number | null;
}

/** `profile` pada payload publik adalah profil kebijakan efektif, bukan baris `profiles` lama. */
interface ProfileRow {
  id: string;
  organization_name: string;
  organization_type: string;
  policy_url: string;
  terms_url: string;
  retention_days: number | null;
  data_request_contact: string | null;
  cross_border_transfer: number | null;
  notice_version: string;
  source: 'organization' | 'platform';
}

type NoticeRow = PolicyNotice;

interface PublicQuestion {
  id: string;
  code: string;
  ord: number;
  type: QuestionType;
  required: boolean;
  section: string;
  section_key: string;
  label: string;
  hint: string | null;
  group_code: string | null;
  dimension_code: string | null;
  order: number;
  option_ids: string[];
}

interface PublicOption extends OptionRow {
  order: number;
}

/** Baris versi lengkap; teks NULL berarti versi belum dibekukan dan mengikuti survei (lihat migrasi 051). */
type PublicVersionRow = VersionRow & Record<keyof SurveyText, string | null>;

function versionText(version: PublicVersionRow, survey: SurveyRow): SurveyText {
  return {
    title: version.title ?? survey.title,
    purpose: version.purpose ?? survey.purpose,
    object_label: version.object_label ?? survey.object_label,
    instructions: version.instructions ?? survey.instructions,
  };
}

interface PublicContext {
  kind: 'public' | 'invitation';
  link?: LinkRow;
  invitation?: InvitationRow;
  assignment?: AssignmentRow;
  survey: SurveyRow;
  version: PublicVersionRow;
  /** Judul, tujuan, sebutan objek, dan petunjuk milik versi yang disajikan, bukan isi draf pembuat. */
  text: SurveyText;
  profile: ProfileRow;
  notice: NoticeRow;
  questions: PublicQuestion[];
  options: PublicOption[];
  images: ReturnType<typeof publicImageShape>[];
  state: 'active' | 'closed' | 'expired' | 'revoked' | 'used';
  canSubmit: boolean;
  /** `surveys.consent_required = 'wajib_upload'`: persetujuan harus disertai bukti pendukung. */
  guardianRequired: boolean;
}

interface AnswerInput {
  question_code: string;
  option_id?: string | null;
  text?: string | null;
}

interface ValidAnswer {
  question: PublicQuestion;
  option: OptionRow | null;
  text: string | null;
  skipped: boolean;
}

interface ConsentRow {
  id: string;
  version_id: string;
  notice_version: string;
  consent_required: string;
  basis: string;
  recorded_at: string;
  guardian_evidence_status: string;
  guardian_evidence_ref: string | null;
  guardian_evidence_file: string | null;
  response_id: string | null;
}

export const publicRouter = Router();

const RESPONDENT_COOKIE = 'svara_respondent';
const CONSENT_TTL_MS = 24 * 60 * 60 * 1000;

function respondentSession(req: AuthedRequest): string | undefined {
  const token = parseCookies(req.headers.cookie)[RESPONDENT_COOKIE];
  return token && /^[A-Za-z0-9_-]{43}$/u.test(token) ? token : undefined;
}

function consentSessionHash(consentId: string, session: string): string {
  return sha256Hex(`${consentId}:${session}`);
}

async function questionRows(versionId: string): Promise<QuestionRow[]> {
  // Metadata gambar ikut dalam query pertanyaan sebagai JSON agar perjalanan publik tidak menambah
  // satu round-trip per request. Postgres mengembalikan kolom ini sebagai teks dan diparse sekali.
  return all<QuestionRow>(
    `SELECT q.*,
            (SELECT json_agg(to_jsonb(si) ORDER BY si.owner_type, si.owner_key)::text
               FROM survey_images si
              WHERE si.version_id = q.version_id) AS images_json
       FROM questions q WHERE q.version_id = ? ORDER BY q.ord, q.code`,
    versionId,
  );
}

async function instrumentRows(versionId: string): Promise<{ questions: QuestionRow[]; optionsByQuestion: Map<string, OptionRow[]>; images: SurveyImageRow[] }> {
  const questions = await questionRows(versionId);
  const optionsByQuestion = new Map<string, OptionRow[]>();
  if (questions.length > 0) {
    const placeholders = questions.map(() => '?').join(', ');
    for (const option of await all<OptionRow>(
      `SELECT * FROM question_options WHERE question_id IN (${placeholders}) ORDER BY question_id, ord`,
      ...questions.map((row) => row.id),
    )) {
      const bucket = optionsByQuestion.get(option.question_id);
      if (bucket) bucket.push(option);
      else optionsByQuestion.set(option.question_id, [option]);
    }
  }
  let images: SurveyImageRow[] = [];
  const encoded = questions[0]?.images_json;
  if (encoded) {
    try {
      const parsed = JSON.parse(encoded) as SurveyImageRow[];
      if (Array.isArray(parsed)) images = parsed;
    } catch {
      images = [];
    }
  }
  return { questions, optionsByQuestion, images };
}

async function publicQuestions(versionId: string): Promise<{ questions: PublicQuestion[]; options: PublicOption[]; images: ReturnType<typeof publicImageShape>[] }> {
  const questions: PublicQuestion[] = [];
  const options: PublicOption[] = [];
  const { questions: rows, optionsByQuestion, images: imageRows } = await instrumentRows(versionId);
  for (const question of rows) {
    const questionOptions = optionsByQuestion.get(question.id) ?? [];
    questions.push({
      id: question.id,
      code: question.code,
      ord: question.ord,
      type: question.type,
      required: question.required === 1,
      section: question.section,
      section_key: question.section_key,
      label: question.label,
      hint: question.hint,
      group_code: question.group_code,
      dimension_code: question.dimension_code,
      order: question.ord,
      option_ids: questionOptions.map((option) => option.id),
    });
    for (const option of questionOptions) options.push({ ...option, order: option.ord });
  }
  return { questions, options, images: imageRows.map(publicImageShape) };
}

export function respondentQuestionSignature(question: QuestionRow, options: OptionRow[], images: SurveyImageRow[]): string {
  return JSON.stringify([
    question.type,
    question.label,
    question.required === 1,
    question.hint,
    question.section,
    images.filter((image) => image.owner_type === 'question' && image.owner_key === question.code || image.owner_type === 'section' && image.owner_key === question.section_key).map((image) => [image.owner_type, image.owner_key, image.sha256, image.alt_text, image.width, image.height]),
    question.group_code,
    question.dimension_code,
    question.direction,
    options.map((option, index) => [option.label, option.value ?? index + 1]),
  ]);
}

/** Diff instrumen yang dibutuhkan responden: kode baru pada versi terbaru dan kode lama yang isinya berubah. */
async function respondentInstrumentDiff(previousVersionId: string, latestVersionId: string): Promise<{ changed: string[]; added: string[] }> {
  if (previousVersionId === latestVersionId) return { changed: [], added: [] };
  const previous = await instrumentRows(previousVersionId);
  const latest = await instrumentRows(latestVersionId);
  const beforeByCode = new Map(previous.questions.map((question) => [question.code, question]));
  const changed: string[] = [];
  const added: string[] = [];
  const beforeImages = await imagesForVersion(previousVersionId);
  const latestImages = await imagesForVersion(latestVersionId);
  for (const question of latest.questions) {
    const before = beforeByCode.get(question.code);
    if (!before) {
      added.push(question.code);
      continue;
    }
    const beforeSignature = respondentQuestionSignature(before, previous.optionsByQuestion.get(before.id) ?? [], beforeImages);
    const latestSignature = respondentQuestionSignature(question, latest.optionsByQuestion.get(question.id) ?? [], latestImages);
    if (beforeSignature !== latestSignature) changed.push(question.code);
  }
  return { changed, added };
}

/**
 * Kebijakan efektif mengikuti lingkup survei: organisasi pemilik, atau platform untuk survei
 * mandiri. `surveys.profile_id`/`profiles` adalah warisan deployment dan tidak dibaca lagi.
 */
interface NoticeSource {
  id: string;
  organization_name: string;
  organization_type: string;
  policy_url: string;
  terms_url: string;
  retention_days: number | null;
  data_request_contact: string | null;
  cross_border_transfer: number | null;
  notice_version: string;
  source: 'organization' | 'platform';
}

interface PolicyNotice {
  id: string;
  version: string;
  effective_date: string;
  purpose: string;
  data_categories: string;
  module15_usage: string;
  retention_text: string;
  recipients: string;
  contact: string;
  rights: string;
  child_data_text: string;
  cross_border_text: string;
}

async function noticeSourceFor(survey: SurveyRow): Promise<NoticeSource> {
  let row = survey.organization_id
    ? await get<Omit<NoticeSource, 'source'>>(
        `SELECT id, name AS organization_name, organization_type,
                policy_url, terms_url, retention_days, data_request_contact, cross_border_transfer, notice_version
           FROM organizations WHERE id = ?`,
        survey.organization_id,
      )
    : await get<Omit<NoticeSource, 'source'>>(
        `SELECT id, organization_name, organization_type, policy_url, terms_url, retention_days,
                data_request_contact, cross_border_transfer, notice_version
           FROM platform_profile WHERE id = 'platform'`,
      );
  if (!row) fail(409, 'policy_source_missing', 'Profil kebijakan survei ini belum dikonfigurasi.');
  // UIX-08: kontak pengendali yang dapat dipakai adalah kolom organisasi survei; bila belum diisi,
  // pengelola platform yang menjadi kanal. Notice tidak menyalin alamat platform diam-diam.
  if (row.data_request_contact === null) {
    const platform = await get<{ data_request_contact: string | null }>(
      "SELECT data_request_contact FROM platform_profile WHERE id = 'platform'",
    );
    row = { ...row, data_request_contact: platform?.data_request_contact ?? null };
  }
  return { ...row, source: survey.organization_id ? 'organization' : 'platform' };
}

async function noticeRow(source: NoticeSource, version: string): Promise<PolicyNotice | undefined> {
  // Aturan pemilihan baris yang sama dipakai bootstrap (`surveyNoticesFor`), jadi layar creator dan
  // pengantar responden tidak dapat menampilkan notice versi yang berbeda.
  return noticeRowFor(source.source, source.id, version);
}

/**
 * Notice harus persis versi yang tercatat pada versi survei. Bila versi itu tidak ada,
 * permintaan gagal (fail closed) alih-alih menampilkan notice versi lain.
 */
async function noticeForVersion(source: NoticeSource, version: string): Promise<PolicyNotice> {
  const row = await noticeRow(source, version);
  if (!row) fail(500, 'notice_version_unavailable', 'Pemberitahuan versi yang diperlukan survei tidak tersedia.');
  return row;
}

/**
 * Dipanggil publish dengan pembaca yang sama dengan endpoint publik, agar tidak ada versi terbit
 * yang tautannya langsung gagal 500. Sumber kebijakan yang hilang tetap 409 `policy_source_missing`.
 */
export async function requirePublishableNotice(survey: SurveyRow, version: string): Promise<void> {
  if (!(await noticeRow(await noticeSourceFor(survey), version))) {
    fail(
      422,
      'notice_version_unavailable',
      `Pemberitahuan privasi versi ${version} untuk survei ini belum tersedia, sehingga tautannya tidak dapat dibuka responden. Minta admin melengkapinya sebelum menerbitkan.`,
    );
  }
}

/** NULL = tanpa batas. Nilai yang tidak dapat diurai dianggap sudah lewat (fail-closed), bukan tanpa batas. */
function invitationExpired(expiresAt: string | null): boolean {
  if (expiresAt === null) return false;
  const at = Date.parse(expiresAt);
  return Number.isNaN(at) || at < Date.now();
}

// SEC-10: path token tidak pernah dibandingkan dengan kolom token; hanya hash yang dicari. ID undangan
// adalah referensi internal, bukan kredensial publik: bentuk `inv_...` sengaja jatuh ke 404 generik
// yang sama dengan token tak dikenal alih-alih dibaca lewat primary key.
async function invitationForToken(token: string): Promise<InvitationRow | undefined> {
  if (publicTokenShape(token) !== 'invitation') return undefined;
  return get<InvitationRow>('SELECT * FROM invitations WHERE token_hash = ?', sha256Hex(token));
}

async function linkForToken(token: string): Promise<LinkRow | undefined> {
  if (publicTokenShape(token) !== 'link') return undefined;
  return get<LinkRow>('SELECT * FROM public_links WHERE token_hash = ?', sha256Hex(token));
}

/**
 * `public_links.closed_reason` yang boleh dilayani ulang ke versi terbit terbaru (BF-04): ditutup oleh
 * versi baru ('superseded') atau oleh penutupan survei ('closed'). Arsip menulis 'archived' dan tidak
 * pernah dihidupkan lagi.
 */
export const CONTINUABLE_CLOSE_REASONS = ['superseded', 'closed'] as const;

function baseState(version: VersionRow, survey: SurveyRow): 'active' | 'closed' | 'expired' | 'revoked' | 'used' {
  if (survey.status !== 'published' || version.status !== 'published') return 'closed';
  return 'active';
}

export async function resolvePublicContext(token: string): Promise<PublicContext> {
  const invitation = await invitationForToken(token);
  if (invitation) {
    const assignment = await get<AssignmentRow>('SELECT * FROM assignments WHERE id = ?', invitation.assignment_id);
    let version = await get<PublicVersionRow>('SELECT * FROM survey_versions WHERE id = ?', invitation.version_id);
    const survey = await get<SurveyRow>('SELECT * FROM surveys WHERE id = ?', invitation.survey_id);
    if (!assignment || !version || !survey) fail(404, 'token_not_found', 'Tautan tidak dikenal.');
    const existing = await get<{ id: string; version_id: string }>('SELECT id, version_id FROM responses WHERE assignment_id = ? LIMIT 1', assignment.id);
    let state = baseState(version, survey);
    if (invitation.status === 'used' || existing) state = 'used';
    else if (invitation.status === 'revoked') state = 'revoked';
    else if (invitation.status === 'expired' || invitationExpired(invitation.expires_at)) state = 'expired';
    // KP-04/NR-05: undangan yang diterbitkan untuk versi lama disajikan sebagai versi terbit terbaru,
    // sama seperti tautan umum BF-04. Kewajiban persetujuan ulang ditegakkan SEC-02: consent_records
    // terikat version_id+notice_version, jadi persetujuan v1 tidak membuka formulir v2. Status undangan
    // used/revoked/expired dan survei yang tidak terbit tetap 'closed' — tidak ada versi pengganti
    // dikarang bila versi lama ditutup tanpa penerbitan baru.
    if (state === 'closed' && version.status !== 'published' && survey.status === 'published') {
      const latest = await get<PublicVersionRow>(
        `SELECT * FROM survey_versions
         WHERE survey_id = ? AND status = 'published' AND number > ?
         ORDER BY number DESC LIMIT 1`,
        survey.id,
        version.number,
      );
      if (latest) {
        version = latest;
        state = 'active';
      }
    }
    const profile = await noticeSourceFor(survey);
    const notice = await noticeForVersion(profile, version.notice_version);
    const { questions, options, images } = await publicQuestions(version.id);
    return {
      kind: 'invitation',
      invitation,
      assignment,
      survey,
      version,
      // Undangan yang sudah dijawab memperlihatkan teks versi yang benar-benar dijawab.
      text: existing && existing.version_id !== version.id ? await versionTextFor(existing.version_id) : versionText(version, survey),
      profile,
      notice,
      questions,
      options,
      images,
      state,
      canSubmit: state === 'active',
      guardianRequired: survey.consent_required === 'wajib_upload',
    };
  }
  const link = await linkForToken(token);
  if (!link) fail(404, 'token_not_found', 'Tautan tidak dikenal.');
  const version0 = await get<PublicVersionRow>('SELECT * FROM survey_versions WHERE id = ? AND survey_id = ?', link.version_id, link.survey_id);
  const survey = await get<SurveyRow>('SELECT * FROM surveys WHERE id = ?', link.survey_id);
  if (!version0 || !survey) fail(404, 'token_not_found', 'Tautan tidak dikenal.');
  let version = version0;
  const expired = link.status === 'expired' || (link.expires_at !== null && Date.parse(link.expires_at) < Date.now());
  // Tautan yang dicabut ditolak sebelum isi survei dibaca; arsip/penutupan tetap dilayani sebagai
  // 'closed' (tanpa pertanyaan, tanpa kiriman) seperti kontrak publik sebelumnya. `revoked` dan
  // `expired` tidak lagi ditulis oleh kode server saat ini, tetapi migrasi lama tidak melarangnya dan
  // instalasi dapat membawa baris historis/manual; cabang ini sengaja dipertahankan fail-closed.
  if (link.status === 'revoked') fail(409, 'link_revoked', 'Tautan ini sudah tidak aktif.');
  let state = baseState(version, survey);
  // Expiry menang atas status baris: tautan yang lewat expires_at selalu 'expired' walau barisnya
  // 'closed'/'active', agar responden tidak mencoba mengisi tautan yang sudah tidak berlaku.
  if (expired) state = 'expired';
  else if (link.status === 'closed') state = 'closed';
  // Versi terbit saat ini berstatus published, jadi sumber remap wajib sudah tidak terbit; arsip menutup
  // survei tanpa menaikkan current_version_id sehingga status versi harus ikut diperiksa. Hanya tautan
  // berstatus 'closed' dengan alasan di CONTINUABLE_CLOSE_REASONS ('superseded' dan 'closed') yang
  // di-remap; komentar migrasi 014 ("remap hanya 'superseded'") mendahului alasan 'closed'. Alasan
  // 'archived', NULL (ditutup sebelum 014, asal penutupan tidak diketahui), dan tautan yang masih
  // 'active' pada versi yang tidak lagi terbit tetap 'closed'.
  if (
    version.status !== 'published' &&
    link.status === 'closed' &&
    CONTINUABLE_CLOSE_REASONS.some((reason) => reason === link.closed_reason) &&
    !expired &&
    survey.status === 'published' &&
    survey.current_version_id !== version.id
  ) {
    // The survey's current_version_id can point to a draft instead of the published version.
    const latest = await get<PublicVersionRow>(
      `SELECT * FROM survey_versions
       WHERE survey_id = ? AND status = 'published' AND number > ?
       ORDER BY number DESC LIMIT 1`,
      link.survey_id,
      version.number,
    );
    if (latest) {
      version = latest;
      state = 'active';
    }
  }
  const profile = await noticeSourceFor(survey);
  const notice = await noticeForVersion(profile, version.notice_version);
  const { questions, options, images } = await publicQuestions(version.id);
  return {
    kind: 'public',
    link,
    survey,
    version,
    text: versionText(version, survey),
    profile,
    notice,
    questions,
    options,
    images,
    state,
    canSubmit: state === 'active',
    guardianRequired: survey.consent_required === 'wajib_upload',
  };
}

// SEC-02: token ini hanya encoding base64url dari id versi agar shape opak secara konvensional dan
// ukurannya tetap pendek; ia BUKAN enkripsi dan tidak menyembunyikan id dari pihak yang membacanya.
// Koreksi 2026-12: komentar lama keliru mengklaim id tidak bocor. Perilaku sengaja tidak diubah karena
// klien dan kontrak consent memakai token ini apa adanya.
function consentVersionToken(versionId: string): string {
  return Buffer.from(versionId, 'utf8').toString('base64url');
}

function timestampMs(value: string | null | undefined): number {
  return value ? Date.parse(value) : Number.NaN;
}

/** Rotasi adalah pencabutan akses seketika; tautan superseded/closed masih sah sebagai jalur remap. */
function accessPathOpen(context: PublicContext): boolean {
  if (context.kind === 'invitation') return context.state === 'active';
  const link = context.link!;
  if (link.expires_at !== null && timestampMs(link.expires_at) < Date.now()) return false;
  if (link.status === 'active') return true;
  return link.status === 'closed' && CONTINUABLE_CLOSE_REASONS.some((reason) => reason === link.closed_reason);
}

function rotatedPublicLink(context: PublicContext): boolean {
  return context.kind === 'public' && context.link?.status === 'closed' && context.link.closed_reason === 'rotated';
}

/** Hanya versi terbit terbaru yang menerima kiriman; versi yang digantikan tidak punya masa tenggang. */
function submissionWindow(
  context: PublicContext,
  _consent: ConsentRow,
  version: VersionRow,
): { open: boolean; reason?: 'superseded' | 'rotated' | 'closed' } {
  if (!accessPathOpen(context)) return { open: false, reason: rotatedPublicLink(context) ? 'rotated' : 'closed' };
  if (context.survey.status !== 'published') return { open: false, reason: 'closed' };
  if (version.status === 'published') return { open: true };
  return { open: false, reason: 'superseded' };
}

function failSubmissionClosed(context: PublicContext, reason?: string): never {
  fail(409, 'submission_closed', 'Versi ini sudah tidak menerima respons.', {
    state: context.state,
    ...(reason ? { reason } : {}),
  });
}

/** Konteks versi lain milik survei yang sama; state/canSubmit akses asal dipertahankan untuk dievaluasi pemanggil. */
async function contextForVersion(context: PublicContext, versionId: string): Promise<PublicContext> {
  if (versionId === context.version.id) return context;
  const version = await get<PublicVersionRow>('SELECT * FROM survey_versions WHERE id = ? AND survey_id = ?', versionId, context.survey.id);
  if (!version) fail(409, 'submission_closed', 'Versi respons ini tidak tersedia lagi.');
  const notice = await noticeForVersion(context.profile, version.notice_version);
  const { questions, options, images } = await publicQuestions(version.id);
  return { ...context, version, text: versionText(version, context.survey), notice, questions, options, images };
}

/**
 * Retry harus divalidasi terhadap versi milik attempt pertama, bukan versi terbit saat ini: sesudah
 * publish berikutnya, isi dan kunci idempotensi yang sama masih milik versi lama. Pertanyaan, opsi,
 * dan consent diambil dari versi attempt agar hash idempotensi bisa dibandingkan apa adanya.
 */
async function contextForStoredAttempt(context: PublicContext, versionId: string): Promise<PublicContext> {
  if (versionId === context.version.id) return { ...context, state: 'active', canSubmit: false };
  const stored = await contextForVersion(context, versionId);
  return { ...stored, state: 'active', canSubmit: false };
}

function publicPayload(context: PublicContext, includeQuestions = false) {
  return {
    kind: context.kind,
    isPublicLink: context.kind === 'public',
    state: context.state,
    canSubmit: context.canSubmit,
    guardianRequired: context.guardianRequired,
    survey: {
      ...context.text,
      organization_id: context.survey.organization_id,
    },
    version: {
      number: context.version.number,
      notice_version: context.version.notice_version,
      identity_gender_enabled: context.version.identity_gender_enabled,
      identity_age_enabled: context.version.identity_age_enabled,
      ...(context.version.identity_schema ? {
        identity_schema: {
          ...context.version.identity_schema,
          custom: context.version.identity_schema.custom.filter(({ mode }) => mode !== 'hidden'),
        },
      } : {}),
    },
    consent_version: consentVersionToken(context.version.id),
    questions: includeQuestions ? context.questions : [],
    options: includeQuestions ? context.options : [],
    images: includeQuestions ? context.images : context.canSubmit
      ? context.images.filter((image) => image.owner_type === 'survey' && image.owner_key === 'banner')
      : [],
    profile: {
      ...context.profile,
      cross_border_transfer:
        context.profile.cross_border_transfer === null ? null : context.profile.cross_border_transfer === 1,
      synthetic_placeholder: false,
    },
    notice: { ...context.notice, synthetic_placeholder: false },
    invitation: context.invitation
      ? {
          code: context.invitation.code,
          status: context.state === 'used' || context.state === 'expired' ? context.state : context.invitation.status,
        }
      : null,
  };
}

async function parseAnswers(context: PublicContext, raw: unknown): Promise<ValidAnswer[]> {
  if (!Array.isArray(raw)) fail(422, 'validation_error', 'answers wajib berupa array.');
  const byCode = new Map<string, AnswerInput>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') fail(422, 'validation_error', 'Format jawaban tidak valid.');
    const row = item as Record<string, unknown>;
    const code =
      typeof row.question_code === 'string'
        ? row.question_code.trim()
        : typeof row.code === 'string'
          ? row.code.trim()
          : '';
    if (!code) fail(422, 'validation_error', 'Kode pertanyaan wajib ada pada setiap jawaban.');
    byCode.set(code, {
      question_code: code,
      option_id: typeof row.option_id === 'string' ? row.option_id : null,
      text: typeof row.text === 'string' ? row.text : null,
    });
  }
  // Opsi seluruh versi sudah dimuat `publicQuestions`; jangan baca ulang tabel opsi per pertanyaan.
  const optionsByQuestion = new Map<string, OptionRow[]>();
  for (const question of context.questions) optionsByQuestion.set(question.id, []);
  for (const option of context.options) optionsByQuestion.get(option.question_id)?.push(option);
  const known = new Set(context.questions.map((question) => question.code));
  for (const code of byCode.keys()) {
    if (!known.has(code)) fail(422, 'unknown_question', `Pertanyaan ${code} bukan bagian dari versi ini.`, { code });
  }
  const result: ValidAnswer[] = [];
  const missing: string[] = [];
  for (const question of context.questions) {
    const input = byCode.get(question.code);
    if (question.type === 'short_text') {
      const text = (input?.text ?? '').trim();
      if (!text) {
        if (question.required) missing.push(question.code);
        result.push({ question, option: null, text: null, skipped: true });
        continue;
      }
      if (text.length > 5000) fail(422, 'validation_error', `Jawaban ${question.code} terlalu panjang.`, { code: question.code });
      result.push({ question, option: null, text, skipped: false });
      continue;
    }
    const options = optionsByQuestion.get(question.id) ?? [];
    let option = options.find((item) => item.id === input?.option_id) ?? null;
    if (!option && input?.option_id) {
      fail(422, 'invalid_option', `Opsi untuk ${question.code} bukan bagian dari pertanyaan ini.`, { code: question.code });
    }
    if (!option && input?.text) {
      const numeric = Number(input.text);
      option = options.find((item) => item.value === numeric) ?? null;
    }
    if (!option) {
      if (question.required) missing.push(question.code);
      result.push({ question, option: null, text: null, skipped: true });
      continue;
    }
    result.push({ question, option, text: null, skipped: false });
  }
  if (missing.length > 0) {
    fail(422, 'required_items_missing', 'Beberapa item wajib belum diisi.', { fields: missing });
  }
  return result;
}

function consentForSession(context: PublicContext, versionId: string, id: string, session: string, lock = false) {
  return get<ConsentRow>(
    `SELECT id, version_id, notice_version, consent_required, basis, recorded_at, guardian_evidence_status, guardian_evidence_ref,
            guardian_evidence_file, response_id
       FROM consent_records
      WHERE id = ? AND survey_id = ? AND version_id = ? AND status = 'granted'
        AND invitation_id IS NOT DISTINCT FROM ? AND public_link_id IS NOT DISTINCT FROM ?
        AND respondent_session_hash = ?${lock ? ' FOR UPDATE' : ''}`,
    id,
    context.survey.id,
    versionId,
    context.invitation?.id ?? null,
    context.link?.id ?? null,
    consentSessionHash(id, session),
  );
}

/**
 * Consent milik sesi ini tanpa syarat versi; dipakai review historis yang harus tetap terbuka untuk
 * attempt pada versi lama sesudah publish berikutnya. Form/review versi lain tetap ditolak pemanggil.
 */
function sessionConsent(context: PublicContext, id: string, session: string, lock = false) {
  return get<ConsentRow>(
    `SELECT id, version_id, notice_version, consent_required, basis, recorded_at, guardian_evidence_status, guardian_evidence_ref,
            guardian_evidence_file, response_id
       FROM consent_records
      WHERE id = ? AND survey_id = ? AND status = 'granted'
        AND invitation_id IS NOT DISTINCT FROM ? AND public_link_id IS NOT DISTINCT FROM ?
        AND respondent_session_hash = ?${lock ? ' FOR UPDATE' : ''}`,
    id,
    context.survey.id,
    context.invitation?.id ?? null,
    context.link?.id ?? null,
    consentSessionHash(id, session),
  );
}

async function failSurveyUpdated(context: PublicContext, previousVersionId?: string): Promise<never> {
  const diff = previousVersionId ? await respondentInstrumentDiff(previousVersionId, context.version.id) : { changed: [], added: [] };
  fail(409, 'survey_updated', 'Survei baru saja diperbarui. Mohon periksa ulang jawaban Anda.', {
    latest_version_id: context.version.id,
    latest_version_number: context.version.number,
    changed_question_codes: diff.changed,
    new_question_codes: diff.added,
  });
}

async function validateCrossVersionConsent(context: PublicContext, consent: ConsentRow): Promise<void> {
  if (consent.version_id === context.version.id) return;
  if (consent.notice_version !== context.version.notice_version || consent.consent_required !== context.survey.consent_required) {
    fail(409, 'consent_renewal_required', 'Pemberitahuan atau syarat persetujuan berubah. Baca pengantar terbaru lalu setujui kembali.');
  }
  const current = visibleIdentityFields(context.version);
  if (current.length) {
    const prior = await get<PublicVersionRow>('SELECT * FROM survey_versions WHERE id = ? AND survey_id = ?', consent.version_id, context.survey.id);
    const previous = new Map(visibleIdentityFields(prior).map((field) => [field.key, field]));
    if (!prior || current.some((field) => {
      const old = previous.get(field.key);
      return !old || (old.mode !== field.mode && field.mode === 'required')
        || ('type' in field && (!('type' in old) || old.label !== field.label || old.type !== field.type
          || field.options.some((option) => !old.options.includes(option))));
    })) {
      fail(409, 'consent_renewal_required', 'Isian identitas yang diminta berubah. Baca pengantar terbaru lalu setujui kembali.', { identity_changed: true });
    }
  }
}

function intendedVersionMatches(context: PublicContext, raw: unknown): boolean {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  try {
    return Buffer.from(raw.trim(), 'base64url').toString('utf8') === context.version.id;
  } catch {
    return false;
  }
}

async function requireConsent(
  context: PublicContext, req: AuthedRequest, consentId: unknown, lock = false,
): Promise<ConsentRow> {
  const id = typeof consentId === 'string' ? consentId.trim() : '';
  if (!id) fail(403, 'consent_required', 'Persetujuan belum tercatat. Buka pengantar dan setujui pemberitahuan.');
  const session = respondentSession(req);
  if (!session) fail(409, 'consent_context_mismatch', 'Buka kembali pengantar dan catat persetujuan untuk sesi ini.');
  const consent = await sessionConsent(context, id, session, lock);
  if (!consent) fail(409, 'consent_context_mismatch', 'Buka kembali pengantar dan catat persetujuan untuk sesi ini.');
  return consent;
}

function requireUnusedConsent(context: PublicContext, consent: ConsentRow): void {
  if (consent.response_id !== null) {
    fail(409, 'consent_already_used', 'Persetujuan ini sudah dipakai untuk satu respons final.');
  }
  const age = Date.now() - Date.parse(consent.recorded_at);
  if (!Number.isFinite(age) || age < 0 || age >= CONSENT_TTL_MS) {
    fail(409, 'consent_expired', 'Persetujuan kedaluwarsa. Buka kembali pengantar untuk mencatat persetujuan baru.');
  }
  if (context.guardianRequired && (
    !['self_attested', 'verified'].includes(consent.guardian_evidence_status)
    || !(consent.guardian_evidence_file || consent.guardian_evidence_ref?.trim())
  )) {
    fail(409, 'guardian_evidence_required', 'Untuk survei ini, persetujuan perlu disertai bukti pendukung. Buka kembali pengantar dan lengkapi bukti.');
  }
}

async function receiptFor(responseId: string) {
  const row = await get<{
    id: string;
    survey_id: string;
    submitted_at: string;
    idempotency_key: string;
    number: number;
    survey_title: string;
  }>(
    `SELECT r.id, r.survey_id, r.submitted_at, r.idempotency_key, v.number, COALESCE(v.title, s.title) AS survey_title
       FROM responses r JOIN survey_versions v ON v.id = r.version_id JOIN surveys s ON s.id = r.survey_id
      WHERE r.id = ?`,
    responseId,
  );
  if (!row) fail(404, 'response_not_found', 'Respons tidak ditemukan.');
  return {
    response_id: row.id,
    survey_id: row.survey_id,
    survey_title: row.survey_title,
    version_number: row.number,
    submitted_at: row.submitted_at,
    status: 'submitted',
    idempotency_key: row.idempotency_key,
  };
}

publicRouter.get('/public/surveys/:token', async (req: AuthedRequest, res: Response) => {
  try {
    const context = await resolvePublicContext(pathParam(req, 'token'));
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: publicPayload(context, false) });
  } catch (error) {
    sendError(res, error);
  }
});

const MINUTE = 60 * 1000;
/**
 * Satu sekolah biasanya memakai satu alamat internet, jadi batas per alamat harus menampung beberapa
 * kelas berisi 60 orang sekaligus. Penyalahgunaan ditahan oleh batas per persetujuan dan per undangan.
 */
const PUBLIC_LIMITS = {
  consentPerLink: { limit: 200, windowMs: MINUTE },
  consentPerInvitation: { limit: 30, windowMs: MINUTE },
  /** Setiap berkas bukti bisa 5 MB, jadi jatahnya lebih kecil daripada persetujuan biasa. */
  evidencePerLink: { limit: 120, windowMs: 10 * MINUTE },
  submitPerAddress: { limit: 600, windowMs: 10 * MINUTE },
  submitPerConsent: { limit: 20, windowMs: 10 * MINUTE },
  wrongCodePerAddress: { limit: 40, windowMs: 10 * MINUTE },
  imagePerLink: { limit: 3000, windowMs: 10 * MINUTE },
  policyPerAddress: { limit: 300, windowMs: MINUTE },
  privacyFilePerAddress: { limit: 120, windowMs: MINUTE },
};

/** Kiriman yang ditolak karena survei baru diperbarui wajib diulang responden, jadi tidak memotong jatah alamatnya. */
const RESUBMIT_CODES = new Set(['survey_updated', 'consent_renewal_required']);

/** Kalimat untuk responden saat tautan atau undangannya tidak bisa dipakai mengisi. */
const UNAVAILABLE_MESSAGE: Record<Exclude<PublicContext['state'], 'active'>, string> = {
  closed: 'Survei ini sedang tidak menerima jawaban.',
  expired: 'Masa berlaku tautan ini sudah habis. Minta tautan baru dari pembuat survei.',
  revoked: 'Undangan ini sudah dicabut. Minta undangan baru dari pembuat survei.',
  used: 'Undangan ini sudah dipakai untuk mengirim jawaban.',
};

function failUnavailable(context: PublicContext): never {
  const message = context.state === 'active' ? UNAVAILABLE_MESSAGE.closed : UNAVAILABLE_MESSAGE[context.state];
  fail(409, `submission_${context.state}`, message, { state: context.state });
}

publicRouter.post('/public/surveys/:token/consent', async (req: AuthedRequest, res: Response) => {
  let storedEvidenceId: string | null = null;
  try {
    const token = pathParam(req, 'token');
    const source = `${clientIp(req)}:${token}`;
    const consentLimit = publicTokenShape(token) === 'invitation' ? PUBLIC_LIMITS.consentPerInvitation : PUBLIC_LIMITS.consentPerLink;
    if (!rateLimit({ key: `consent:${source}`, ...consentLimit })) {
      fail(429, 'rate_limited', 'Terlalu banyak permintaan. Coba lagi sebentar.');
    }
    const context = await resolvePublicContext(token);
    if (!context.canSubmit) failUnavailable(context);
    const click = req.body?.respondent_click === true;
    const eligibility = req.body?.eligibility === true;
    const evidenceRef = typeof req.body?.guardian_evidence_ref === 'string' ? req.body.guardian_evidence_ref.trim() : '';
    const hasEvidenceFile = req.body?.guardian_evidence_file !== undefined;
    if (!click || !eligibility) {
      fail(422, 'consent_incomplete', 'Konfirmasi kelayakan dan persetujuan wajib dicentang.');
    }
    // Berkas hanya bermakna pada survei yang mewajibkan bukti; jangan menerimanya diam-diam sebagai data yatim.
    if (hasEvidenceFile && !context.guardianRequired) {
      fail(422, 'invalid_evidence', 'Berkas bukti pendukung hanya diterima untuk survei yang mewajibkan bukti pendukung.');
    }
    if (context.guardianRequired && !evidenceRef && !hasEvidenceFile) {
      fail(422, 'guardian_evidence_required', 'Untuk survei ini, persetujuan perlu disertai bukti pendukung.');
    }
    if (hasEvidenceFile && !rateLimit({ key: `consent-evidence:${source}`, ...PUBLIC_LIMITS.evidencePerLink })) {
      fail(429, 'rate_limited', 'Terlalu banyak berkas bukti dikirim. Coba lagi beberapa menit lagi.');
    }
    // Batas ukuran, MIME, dan isi diperiksa seluruhnya di memori sebelum satu byte pun ditulis.
    const upload: GuardianEvidenceUpload | null = hasEvidenceFile
      ? decodeGuardianEvidence(req.body.guardian_evidence_file, req.body?.guardian_evidence_mime, req.body?.guardian_evidence_name)
      : null;
    // SEC-02: persetujuan hanya sah untuk versi+notice yang benar-benar dirender pada intro. Klien mengirim
    // consent_version dari konteks yang tampil; remap tautan lama tidak boleh diam-diam mengganti notice yang disetujui.
    const shownToken = typeof req.body?.version_id === 'string' ? req.body.version_id.trim() : '';
    if (!shownToken) {
      fail(422, 'version_id_required', 'Muat ulang pengantar sebelum menyetujui pemberitahuan.');
    }
    const consentId = newId('c');
    const existingSession = respondentSession(req);
    const session = existingSession ?? randomBytes(32).toString('base64url');
    const basis = context.guardianRequired ? 'Persetujuan dengan bukti pendukung' : 'Persetujuan diri';
    // SEC-04/BF-03: bukti adalah pernyataan yang belum dimoderasi; status baru berubah lewat
    // keputusan operator organisasi pada PATCH /org/guardian-evidence/:consentId.
    const guardianStatus = context.guardianRequired ? 'self_attested' : 'not_required';
    const recordedAt = nowIso();
    if (upload) {
      await writeGuardianEvidence(consentId, upload);
      storedEvidenceId = consentId;
    }
    await withTx(async () => {
      // Versi diperiksa di dalam transaksi agar publish yang terjadi setelah resolve tidak lolos.
      // Kunci baris menentukan urutan sah: consent yang menang balapan tercatat sebelum penutupan,
      // sedangkan consent yang menunggu publish melihat versi sudah closed dan ditolak.
      const shownVersionId = Buffer.from(shownToken, 'base64url').toString('utf8');
      if (shownVersionId !== context.version.id) {
        fail(409, 'notice_changed', 'Pemberitahuan atau versi survei berubah. Baca ulang pengantar lalu setujui.');
      }
      const freshVersion = await get<{ status: string }>(
        'SELECT status FROM survey_versions WHERE id = ? FOR NO KEY UPDATE',
        context.version.id,
      );
      if (freshVersion?.status !== 'published') {
        failSubmissionClosed(context, 'closed');
      }
      await run(
        `INSERT INTO consent_records (id, survey_id, version_id, notice_version, consent_required, basis, status, recorded_at,
          respondent_click, guardian_evidence_status, guardian_evidence_ref, guardian_evidence_file,
          guardian_evidence_mime, guardian_evidence_size, guardian_evidence_uploaded_at,
          invitation_id, public_link_id, respondent_session_hash, response_id)
         VALUES (?, ?, ?, ?, ?, ?, 'granted', ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        consentId,
        context.survey.id,
        context.version.id,
        context.version.notice_version,
        context.survey.consent_required,
        basis,
        recordedAt,
        guardianStatus,
        context.guardianRequired ? evidenceRef : null,
        upload?.fileName ?? null,
        upload?.mime ?? null,
        upload?.size ?? null,
        upload ? recordedAt : null,
        context.invitation?.id ?? null,
        context.link?.id ?? null,
        consentSessionHash(consentId, session),
      );
      // Catat notice yang benar-benar ditampilkan, terpisah dari notice_version pada versi survei.
      await run(
        `INSERT INTO consent_notice_versions (consent_id, source, source_id, notice_id, notice_version, effective_date, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        consentId,
        context.profile.source,
        context.profile.id,
        context.notice.id,
        context.notice.version,
        context.notice.effective_date,
        recordedAt,
      );
    });
    await auditPublic('Persetujuan tercatat', `${context.survey.id} · v${context.version.number}`, 'berhasil');
    res.setHeader('Cache-Control', 'no-store');
    if (!existingSession) {
      res.cookie(RESPONDENT_COOKIE, session, {
        path: '/api/v1/public/surveys',
        httpOnly: true,
        sameSite: 'lax',
        secure: secureCookie(req),
      });
    }
    res.status(201).json({
      data: {
        consent_id: consentId,
        notice_version: context.version.notice_version,
        notice_source: context.profile.source,
        basis,
        guardian_evidence_status: guardianStatus,
        recorded_at: recordedAt,
      },
    });
  } catch (error) {
    // Setiap kegagalan setelah berkas ditulis (mis. notice berubah) tidak boleh meninggalkan berkas yatim.
    if (storedEvidenceId) await removeGuardianEvidence(storedEvidenceId).catch(() => undefined);
    sendError(res, error);
  }
});

async function loadPublicForm(req: AuthedRequest, res: Response, allowRetry: boolean) {
  try {
    const resolved = await resolvePublicContext(pathParam(req, 'token'));
    const consentId = typeof req.query.consent_id === 'string' ? req.query.consent_id.trim() : '';
    const session = respondentSession(req);
    const owned = consentId && session ? await sessionConsent(resolved, consentId, session) : undefined;
    // Review retry milik attempt historis memakai versi milik consent, bukan versi terbit sekarang.
    const retryOnly = allowRetry && owned !== undefined && owned.response_id !== null;
    const context = retryOnly && owned.version_id !== resolved.version.id
      ? await contextForStoredAttempt(resolved, owned.version_id)
      : resolved;
    if (!retryOnly) {
      if (!owned) await requireConsent(context, req, req.query.consent_id);
      if (!owned) fail(409, 'consent_context_mismatch', 'Buka kembali pengantar dan catat persetujuan untuk sesi ini.');
      await validateCrossVersionConsent(context, owned);
      // Review adalah gerbang final: responden harus memuat ulang dan menyatakan versi terbaru.
      // Form selalu menampilkan versi terbaru agar jawaban dapat dibawa per kode pertanyaan.
      if (allowRetry && owned.version_id !== context.version.id && !intendedVersionMatches(context, req.query.version_id)) {
        await failSurveyUpdated(context, owned.version_id);
      }
    }
    const consent = owned ?? await requireConsent(context, req, req.query.consent_id);
    if (!retryOnly) {
      if (!context.canSubmit) failUnavailable(context);
      requireUnusedConsent(context, consent);
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      data: {
        ...publicPayload(context, true),
        ...(retryOnly ? { retryOnly: true, canSubmit: false } : {}),
        consent: {
          consent_id: consent.id,
          notice_version: consent.notice_version,
          basis: consent.basis,
          guardian_evidence_status: consent.guardian_evidence_status,
        },
      },
    });
  } catch (error) {
    sendError(res, error);
  }
}

publicRouter.get('/public/surveys/:token/form', (req: AuthedRequest, res: Response) => loadPublicForm(req, res, false));
publicRouter.get('/public/surveys/:token/review', (req: AuthedRequest, res: Response) => loadPublicForm(req, res, true));

publicRouter.post('/public/invitations/resolve', async (req: AuthedRequest, res: Response) => {
  try {
    const wrongCodeKey = `invite-code:${clientIp(req)}`;
    if (!rateLimit({ key: wrongCodeKey, ...PUBLIC_LIMITS.wrongCodePerAddress })) {
      fail(429, 'rate_limited', 'Terlalu banyak percobaan. Coba lagi nanti.');
    }
    const candidates = invitationCodeCandidates('UND', asString(req.body?.code ?? '', 'code', 80));
    if (candidates.length === 0) fail(422, 'validation_error', 'Kode undangan wajib diisi.');
    let invitation: { id: string; status: string; expires_at: string | null; survey_id: string; token_ciphertext: string | null } | undefined;
    for (const candidate of candidates) {
      invitation ??= await get('SELECT id, status, expires_at, survey_id, token_ciphertext FROM invitations WHERE code = ?', candidate);
    }
    if (!invitation) fail(404, 'invitation_not_found', 'Kode undangan tidak dikenal.');
    if (invitation.status !== 'active') fail(409, 'invitation_inactive', 'Undangan ini tidak aktif.');
    if (invitationExpired(invitation.expires_at)) {
      fail(409, 'invitation_expired', 'Undangan ini sudah kedaluwarsa.');
    }
    // SEC-09/SEC-10: ID undangan bukan kredensial publik. Penukaran kode membuka ciphertext dan
    // mengembalikan URL bertoken panjang; undangan lama tanpa ciphertext gagal tertutup dan harus
    // diterbitkan ulang oleh pembuat survei. Token tidak pernah dicatat ke audit.
    const token = decryptLinkToken(invitation.token_ciphertext);
    if (!token || publicTokenShape(token) !== 'invitation') {
      fail(409, 'invitation_unavailable', 'Tautan undangan tidak tersedia. Minta pembuat survei menerbitkan ulang undangan.');
    }
    // Hanya kode yang gagal yang memotong jatah, jadi satu kelas bisa menukar kodenya masing-masing.
    rateLimitRefund(wrongCodeKey);
    await auditPublic('Tukar kode undangan', `${invitation.survey_id} · ${invitation.id}`, 'berhasil');
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: { url: `/s/${token}` } });
  } catch (error) {
    sendError(res, error);
  }
});

publicRouter.post('/public/surveys/:token/responses', async (req: AuthedRequest, res: Response) => {
  let auditObject = 'respons';
  const addressKey = `submit:${clientIp(req)}`;
  try {
    if (!rateLimit({ key: addressKey, ...PUBLIC_LIMITS.submitPerAddress })) {
      fail(429, 'rate_limited', 'Terlalu banyak pengiriman. Coba lagi nanti.');
    }
    const submittedConsent = typeof req.body?.consent_id === 'string' ? req.body.consent_id.trim() : '';
    if (submittedConsent && !rateLimit({ key: `submit-consent:${submittedConsent}`, ...PUBLIC_LIMITS.submitPerConsent })) {
      // Satu perangkat yang mengulang terus tidak boleh menghabiskan jatah teman-temannya.
      rateLimitRefund(addressKey);
      fail(429, 'rate_limited', 'Terlalu banyak pengiriman. Coba lagi nanti.');
    }
    const key = req.get('idempotency-key')?.trim() ?? '';
    if (key.length < 8 || key.length > 128) {
      console.warn('[api] pengiriman respons tanpa header Idempotency-Key yang sah (8-128 karakter)');
      fail(422, 'idempotency_key_required', 'Jawaban belum terkirim. Muat ulang halaman, lalu kirim lagi.');
    }
    let context = await resolvePublicContext(pathParam(req, 'token'));
    auditObject = `${context.survey.id} · v${context.version.number}`;
    const scope = context.kind === 'invitation' ? `invitation:${context.invitation!.id}` : `public:${context.link!.id}`;
    const outcome = await withTx(async () => {
      // Serialkan retry dengan kunci yang sama sebelum memeriksa idempotensi.
      await get('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', `${scope}:${key}`);
      const existingAttempt = await get<{ response_id: string; payload_hash: string; version_id: string }>(
        `SELECT a.response_id, a.payload_hash, r.version_id
           FROM submission_attempts a JOIN responses r ON r.id = a.response_id
          WHERE a.scope = ? AND a.idempotency_key = ?`,
        scope,
        key,
      );
      if (existingAttempt) {
        const attemptContext = await contextForStoredAttempt(context, existingAttempt.version_id);
        const bound = await get<{ consent_id: string }>(
          'SELECT id AS consent_id FROM consent_records WHERE response_id = ?',
          existingAttempt.response_id,
        );
        const session = respondentSession(req);
        const attemptConsent = bound && session
          ? await consentForSession(context, attemptContext.version.id, bound.consent_id, session)
          : undefined;
        if (attemptConsent?.response_id !== existingAttempt.response_id) {
          fail(409, 'consent_context_mismatch', 'Buka kembali pengantar dan catat persetujuan untuk sesi ini.');
        }
        const answers = await parseAnswers(attemptContext, req.body?.answers);
        const legacyRetry = legacyNamelessRetry(attemptContext.version, req.body?.respondent_name);
        const identity = respondentIdentityInput(attemptContext.version, req.body ?? {}, legacyRetry);
        const hash = payloadHash({
          consent_id: attemptConsent.id,
          ...(legacyRetry ? { respondent_email: identity.respondent_email } : identity),
          answers: answers.map((answer) => ({
            code: answer.question.code,
            option_id: answer.option?.id ?? null,
            text: answer.text,
            skipped: answer.skipped,
          })),
        });
        if (existingAttempt.payload_hash !== hash) {
          fail(409, 'idempotency_conflict', 'Kunci pengiriman yang sama dipakai dengan isi berbeda.', { retryable: false });
        }
        return { receipt: await receiptFor(existingAttempt.response_id), created: false };
      }
      const consentId = typeof req.body?.consent_id === 'string' ? req.body.consent_id.trim() : '';
      if (!consentId) fail(403, 'consent_required', 'Persetujuan belum tercatat. Buka pengantar dan setujui pemberitahuan.');
      const session = respondentSession(req);
      if (!session) fail(409, 'consent_context_mismatch', 'Buka kembali pengantar dan catat persetujuan untuk sesi ini.');
      const consent = await sessionConsent(context, consentId, session);
      if (!consent) fail(409, 'consent_context_mismatch', 'Buka kembali pengantar dan catat persetujuan untuk sesi ini.');
      const initialWindow = submissionWindow(context, consent, context.version);
      if (!initialWindow.open) failSubmissionClosed(context, initialWindow.reason);
      await validateCrossVersionConsent(context, consent);
      const staleIntendedVersion = !intendedVersionMatches(context, req.body?.version_id) && consent.version_id !== context.version.id;
      // Versi lama harus memicu muat ulang sebelum jawaban lama divalidasi terhadap instrumen baru;
      // kalau tidak, pertanyaan wajib yang baru ditambahkan keliru menutupi survey_updated.
      if (staleIntendedVersion) await failSurveyUpdated(context, consent.version_id);
      const answers = await parseAnswers(context, req.body?.answers);
      const identity = respondentIdentityInput(context.version, req.body ?? {});
      const hash = payloadHash({
        consent_id: consent.id,
        ...identity,
        answers: answers.map((answer) => ({
          code: answer.question.code,
          option_id: answer.option?.id ?? null,
          text: answer.text,
          skipped: answer.skipped,
        })),
      });
      // Kunci survei lebih dulu, seperti publish, arsip, dan terbit ulang undangan, baru baris undangan.
      await get('SELECT id FROM surveys WHERE id = ? FOR NO KEY UPDATE', context.survey.id);
      if (context.kind === 'invitation') {
        const lockedInvitation = await get<{ status: string; used_at: string | null; expires_at: string | null }>(
          'SELECT status, used_at, expires_at FROM invitations WHERE id = ? FOR UPDATE',
          context.invitation!.id,
        );
        if (!lockedInvitation || lockedInvitation.status !== 'active' || lockedInvitation.used_at) {
          fail(409, 'invitation_inactive', 'Undangan ini sudah tidak aktif.');
        }
        if (invitationExpired(lockedInvitation.expires_at)) {
          fail(409, 'invitation_expired', 'Undangan ini sudah kedaluwarsa.');
        }
        const existing = await get<{ id: string }>('SELECT id FROM responses WHERE assignment_id = ? LIMIT 1', context.assignment!.id);
        if (existing) fail(409, 'already_submitted', 'Undangan ini sudah digunakan untuk respons final.');
      }
      // Pastikan versi yang divalidasi masih versi terbit terbaru.
      const latestPublished = await get<{ id: string; number: number }>(
        "SELECT id, number FROM survey_versions WHERE survey_id = ? AND status = 'published' ORDER BY number DESC LIMIT 1",
        context.survey.id,
      );
      if (!latestPublished || latestPublished.id !== context.version.id) await failSurveyUpdated(context, consent.version_id);
      const lockedConsent = await requireConsent(context, req, consent.id, true);
      requireUnusedConsent(context, lockedConsent);
      // Urutan kunci mengikuti publish/close (versi lalu tautan) agar submit serentak tidak deadlock.
      // Kunci versi sampai transaksi selesai: submit yang menang balapan dianggap sebelum close;
      // submit yang menunggu melihat status final. Ini juga mengikat close/archive manual.
      const freshVersion = await get<{ status: string; closed_at: string | null }>(
        'SELECT status, closed_at FROM survey_versions WHERE id = ? FOR NO KEY UPDATE',
        context.version.id,
      );
      if (!freshVersion) failSubmissionClosed(context, 'closed');
      context = { ...context, version: { ...context.version, ...freshVersion } };
      if (context.kind === 'public') {
        const freshLink = await get<{ status: string; closed_reason: string | null; expires_at: string | null }>(
          'SELECT status, closed_reason, expires_at FROM public_links WHERE id = ? FOR UPDATE',
          context.link!.id,
        );
        if (!freshLink) fail(404, 'public_link_not_found', 'Tautan survei tidak ditemukan atau sudah tidak berlaku.');
        context = {
          ...context,
          link: { ...context.link!, status: freshLink.status, closed_reason: freshLink.closed_reason, expires_at: freshLink.expires_at },
        };
        if (rotatedPublicLink(context)) failSubmissionClosed(context, 'rotated');
        if (freshLink.expires_at !== null && timestampMs(freshLink.expires_at) < Date.now()) {
          fail(409, 'submission_expired', 'Tautan survei sudah kedaluwarsa.', { state: 'expired' });
        }
      }
      const responseId = newId('r');
      const respondentId = newId('p');
      const now = nowIso();
      const window = submissionWindow(context, lockedConsent, context.version);
      if (!window.open) failSubmissionClosed(context, window.reason);
      if (staleIntendedVersion) await failSurveyUpdated(context, consent.version_id);
      await run(
        'INSERT INTO respondents (id, source, external_ref, email, name, gender, age, custom_identity, created_at) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?)',
        respondentId,
        context.kind === 'invitation' ? 'invitation' : 'public_link',
        identity.respondent_email,
        identity.respondent_name,
        identity.respondent_gender,
        identity.respondent_age,
        JSON.stringify(identity.respondent_custom ?? {}),
        now,
      );
      await run(
        `INSERT INTO responses (id, survey_id, version_id, assignment_id, respondent_id, collection_mode, identity_source, submitted_at, idempotency_key)
         VALUES (?, ?, ?, ?, ?, 'standalone', 'local', ?, ?)`,
        responseId,
        context.survey.id,
        context.version.id,
        context.assignment?.id ?? null,
        respondentId,
        now,
        key,
      );
      for (const answer of answers) {
        await run(
          `INSERT INTO answers (id, response_id, question_id, question_code, option_id, value, text, skipped)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          newId('ans'),
          responseId,
          answer.question.id,
          answer.question.code,
          answer.option?.id ?? null,
          answer.option?.value ?? null,
          answer.text,
          answer.skipped ? 1 : 0,
        );
      }
      const consumed = await run(
        'UPDATE consent_records SET response_id = ? WHERE id = ? AND response_id IS NULL',
        responseId,
        consent.id,
      );
      if (consumed !== 1) fail(409, 'consent_already_used', 'Persetujuan ini sudah dipakai untuk satu respons final.');
      await run(
        'INSERT INTO submission_attempts (id, scope, idempotency_key, payload_hash, response_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        newId('sa'),
        scope,
        key,
        hash,
        responseId,
        now,
      );
      if (context.kind === 'invitation') {
        await run("UPDATE invitations SET status = 'used', used_at = ?, token_ciphertext = NULL WHERE id = ?", now, context.invitation!.id);
      }
      await run(
        `INSERT INTO integration_events (id, event_id, type, target, status, attempts, at, simulated, response_id, last_error, payload)
         VALUES (?, ?, 'survey.submitted', 'module_13', 'delivered', 1, ?, 1, ?, NULL, NULL)`,
        newId('ie'),
        newId('ev'),
        now,
        responseId,
      );
      // Antrean ditulis dalam transaksi respons: notifikasi tidak pernah menunjuk respons yang rollback,
      // dan restart API tidak menghilangkan email yang sudah dijanjikan.
      await enqueueResponseNotification({ surveyId: context.survey.id, responseId, submittedAt: now });
      return { receipt: await receiptFor(responseId), created: true };
    });
    await auditPublic('Kirim respons', auditObject, 'berhasil', {
      response_id: outcome.receipt.response_id,
      version_id: context.version.id,
      kind: context.kind,
    });
    res.status(outcome.created ? 201 : 200).json({ data: outcome.receipt });
  } catch (error) {
    if (error instanceof ApiError && RESUBMIT_CODES.has(error.code)) rateLimitRefund(addressKey);
    if (error instanceof ApiError && error.status >= 400) {
      await auditPublic('Kirim respons', auditObject, 'ditolak', { code: error.code }).catch((auditError) => {
        console.error('[api] audit penolakan gagal', auditError);
      });
    }
    sendError(res, error);
  }
});

publicRouter.get('/public/surveys/:token/receipt/:responseId', async (req: AuthedRequest, res: Response) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const key = req.get('idempotency-key')?.trim() ?? '';
    if (!key) {
      console.warn('[api] pemulihan bukti tanpa header Idempotency-Key');
      fail(422, 'idempotency_key_required', 'Bukti pengiriman tidak dapat dibuka dari perangkat ini.');
    }
    const session = respondentSession(req);
    if (!session) fail(404, 'receipt_not_found', 'Bukti tidak ditemukan untuk konteks ini.');
    const context = await resolvePublicContext(pathParam(req, 'token'));
    const scope = context.kind === 'invitation' ? `invitation:${context.invitation!.id}` : `public:${context.link!.id}`;
    const responseId = pathParam(req, 'responseId');
    const attempt = await get<{ consent_id: string; version_id: string }>(
      `SELECT c.id AS consent_id, r.version_id
         FROM submission_attempts a
         JOIN responses r ON r.id = a.response_id
         JOIN consent_records c ON c.response_id = r.id
        WHERE a.scope = ? AND a.idempotency_key = ? AND a.response_id = ?`,
      scope,
      key,
      responseId,
    );
    const consent = attempt && await consentForSession(context, attempt.version_id, attempt.consent_id, session);
    if (consent?.response_id !== responseId) {
      fail(404, 'receipt_not_found', 'Bukti tidak ditemukan untuk konteks ini.');
    }
    res.json({ data: await receiptFor(responseId) });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * BF-10: halaman kebijakan publik dibaca dari data kebijakan yang berlaku — organisasi dan profil
 * platform — bukan dari tabel `profiles`/`notices` legacy yang dipertahankan hanya untuk seed dan
 * pembacaan historis. Kontak diambil dari profil yang sama; placeholder hanya bila tidak satu pun
 * organisasi mengisi kontak, dan ditandai `synthetic_placeholder`.
 */
/**
 * Daftar organisasi untuk pemilih routing permintaan data publik. Sengaja hanya id+nama:
 * kontak, retensi, dan metadata pengendali lain tidak diperlukan untuk memilih tujuan permintaan.
 */
publicRouter.get('/public/organizations', async (req: AuthedRequest, res: Response) => {
  try {
    if (!rateLimit({ key: `public-organizations:${clientIp(req)}`, limit: 60, windowMs: 60 * 1000 })) {
      fail(429, 'rate_limited', 'Terlalu banyak permintaan. Coba lagi sebentar lagi.');
    }
    const organizations = await all<{ id: string; name: string }>(
      'SELECT id, name FROM organizations ORDER BY name, id',
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: organizations });
  } catch (error) {
    sendError(res, error);
  }
});

/** Dokumen privasi satu organisasi. Kontak sengaja scoped ke organisasi itu, bukan kontak pertama global. */
publicRouter.get('/public/org-privacy/:orgId', async (req: AuthedRequest, res: Response) => {
  try {
    if (!rateLimit({ key: `org-privacy:${clientIp(req)}`, ...PUBLIC_LIMITS.policyPerAddress })) {
      fail(429, 'rate_limited', 'Terlalu banyak permintaan. Coba lagi sebentar.');
    }
    const orgId = pathParam(req, 'orgId');
    const row = await get<{
      id: string; name: string; data_request_contact: string | null;
      document_id: string | null; version: number | null; kind: 'text' | 'file' | null;
      content_text: string | null; file_name: string | null; file_mime: string | null;
      file_sha256: string | null; file_size: number | null; created_at: string | null;
    }>(
      `SELECT o.id, o.name, o.data_request_contact, d.id AS document_id, d.version, d.kind, d.content_text,
              d.file_name, d.file_mime, d.file_sha256, d.file_size, d.created_at
         FROM organizations o LEFT JOIN organization_privacy_documents d
           ON d.id = o.privacy_document_id AND d.organization_id = o.id
        WHERE o.id = ?`,
      orgId,
    );
    if (!row) fail(404, 'org_not_found', 'Organisasi tidak ditemukan.');
    const type = row.kind ?? 'none';
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: {
      organization_id: row.id,
      organization_name: row.name,
      type,
      version: row.version,
      text: type === 'text' ? row.content_text : null,
      file_name: type === 'file' ? row.file_name : null,
      file_mime: type === 'file' ? row.file_mime : null,
      sha256: row.file_sha256,
      file_size: row.file_size,
      updated_at: row.created_at,
      file_available: type === 'file' && row.document_id ? await orgPrivacyFileExists(row.id, row.document_id) : null,
      data_request_contact: row.data_request_contact,
    } });
  } catch (error) {
    sendError(res, error);
  }
});

publicRouter.get('/public/org-privacy/:orgId/file', async (req: AuthedRequest, res: Response) => {
  try {
    if (!rateLimit({ key: `org-privacy-file:${clientIp(req)}`, ...PUBLIC_LIMITS.privacyFilePerAddress })) {
      fail(429, 'rate_limited', 'Terlalu banyak permintaan. Coba lagi sebentar.');
    }
    const orgId = pathParam(req, 'orgId');
    const row = await get<{
      document_id: string | null; kind: string | null; file_sha256: string | null; file_name: string | null;
    }>(
      `SELECT d.id AS document_id, d.kind, d.file_sha256, d.file_name
         FROM organizations o LEFT JOIN organization_privacy_documents d
           ON d.id = o.privacy_document_id AND d.organization_id = o.id
        WHERE o.id = ?`,
      orgId,
    );
    if (!row?.document_id || row.kind !== 'file') fail(404, 'privacy_file_not_found', 'Berkas kebijakan belum diunggah.');
    const buffer = await readOrgPrivacyFile(orgId, row.document_id);
    if (!buffer || orgPrivacyHash(buffer) !== row.file_sha256) {
      console.error(`[api] berkas kebijakan ${row.document_id} ${buffer ? 'tidak cocok dengan hash tersimpan' : 'tidak ada di penyimpanan'}`);
      fail(buffer ? 409 : 404, buffer ? 'privacy_file_mismatch' : 'privacy_file_missing', 'Berkas kebijakan sedang tidak dapat dibuka.');
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', String(buffer.length));
    res.end(buffer);
  } catch (error) {
    sendError(res, error);
  }
});

publicRouter.get('/public/policy', async (req: AuthedRequest, res: Response) => {
  try {
    if (!rateLimit({ key: `public-policy:${clientIp(req)}`, ...PUBLIC_LIMITS.policyPerAddress })) {
      fail(429, 'rate_limited', 'Terlalu banyak permintaan. Coba lagi sebentar.');
    }
    const organizations = await all<{
      id: string;
      name: string;
      organization_type: string;
      policy_url: string;
      terms_url: string;
      retention_days: number | null;
      data_request_contact: string | null;
      cross_border_transfer: number | null;
      notice_version: string;
    }>(
      `SELECT id, name, organization_type, policy_url, terms_url, retention_days, data_request_contact,
              cross_border_transfer, notice_version
         FROM organizations ORDER BY name, id`,
    );
    const platform = await get<{
      organization_name: string;
      organization_type: string;
      policy_url: string;
      terms_url: string;
      retention_days: number | null;
      data_request_contact: string | null;
      cross_border_transfer: number | null;
      notice_version: string;
    }>(
      `SELECT organization_name, organization_type, policy_url, terms_url, retention_days, data_request_contact,
              cross_border_transfer, notice_version
         FROM platform_profile WHERE id = 'platform'`,
    );
    const sources = [
      ...organizations.map((row) => ({
        source: 'organization' as const,
        id: row.id,
        organization_name: row.name,
        organization_type: row.organization_type,
        policy_url: row.policy_url,
        terms_url: row.terms_url,
        retention_days: row.retention_days,
        data_request_contact: row.data_request_contact,
        cross_border_transfer: row.cross_border_transfer === null ? null : row.cross_border_transfer === 1,
        notice_version: row.notice_version,
      })),
      ...(platform
        ? [{
            source: 'platform' as const,
            id: 'platform',
            organization_name: platform.organization_name,
            organization_type: platform.organization_type,
            policy_url: platform.policy_url,
            terms_url: platform.terms_url,
            retention_days: platform.retention_days,
            data_request_contact: platform.data_request_contact,
            cross_border_transfer: platform.cross_border_transfer === null ? null : platform.cross_border_transfer === 1,
            notice_version: platform.notice_version,
          }]
        : []),
    ];
    const contact = sources
      .map((row) => row.data_request_contact)
      .find((value): value is string => typeof value === 'string' && value.trim().length > 0);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      data: {
        sources,
        data_request_contact: contact ?? 'privasi@organisasi.contoh',
        synthetic_placeholder: contact === undefined,
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

// Lacak status publik: sengaja minim — tanpa kontak, catatan, identitas organisasi, atau ID internal
// agar halaman publik tidak menjadi saluran kebocoran data pribadi. Kode tidak dikenal, tidak valid,
// atau sudah dianonimkan memperoleh 404 yang seragam.
publicRouter.get('/data-requests/track/:code', async (req: AuthedRequest, res: Response) => {
  try {
    if (!rateLimit({ key: `data-request-track:${clientIp(req)}`, limit: 30, windowMs: 60 * 60 * 1000 })) {
      fail(429, 'rate_limited', 'Terlalu banyak percobaan. Coba lagi nanti.');
    }
    const code = normalizeTrackingCode(pathParam(req, 'code'));
    const row = validTrackingCodeShape(code)
      ? await get<{ type: string; status: string; created_at: string }>(
        `SELECT type, status, created_at FROM data_requests
          WHERE tracking_code_hash = ? AND anonymized_at IS NULL`,
        trackingCodeHash(code),
      )
      : undefined;
    if (!row) {
      fail(404, 'not_found', 'Kode pelacakan tidak ditemukan. Periksa kembali penulisannya.');
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      data: {
        type: row.type,
        status: row.status,
        created_at: row.created_at,
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

publicRouter.post('/data-requests', async (req: AuthedRequest, res: Response) => {
  try {
    if (!rateLimit({ key: `data-request:${clientIp(req)}`, limit: 10, windowMs: 60 * 60 * 1000 })) {
      fail(429, 'rate_limited', 'Terlalu banyak permintaan. Coba lagi nanti.');
    }
    const type = asString(req.body?.type ?? '', 'type', 80);
    const contact = asString(req.body?.contact ?? '', 'contact', 200);
    const note = asString(req.body?.note ?? '', 'note', 2000);
    if (!type) fail(422, 'validation_error', 'Jenis permintaan wajib diisi.');
    if (!contact) fail(422, 'validation_error', 'Kontak wajib diisi agar pengelola dapat menindaklanjuti.');
    // Tautan organisasi adalah petunjuk routing dari halaman privasi organisasi. Id yang tidak dikenal
    // dibuang ke NULL (platform-level) alih-alih menolak permintaan responden atas konteks di luar kendalinya.
    const rawOrg = asString(req.body?.organization_id ?? '', 'organization_id', 80).trim();
    const organizationId = rawOrg
      ? (await get<{ id: string }>('SELECT id FROM organizations WHERE id = ?', rawOrg))?.id ?? null
      : null;
    const created = await createDataRequest({
      type,
      contact,
      note: note || null,
      organizationId,
    });
    // Audit publik sengaja tidak memuat contact, note, organization_id, maupun kode pelacakan plaintext.
    await auditPublic('Permintaan data', created.id, 'berhasil', { type });
    res.status(201).json({
      data: {
        id: created.id,
        type: created.type,
        status: created.status,
        created_at: created.created_at,
        tracking_code: created.tracking_code,
        message: 'Permintaan diterima dan akan diverifikasi pengelola. Simpan kode pelacakan ini; kode hanya ditampilkan sekali.',
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});


publicRouter.get('/public/surveys/:token/images/:imageId', async (req: AuthedRequest, res: Response) => {
  try {
    const token = pathParam(req, 'token');
    // Satu kelas membuka formulir bergambar bersamaan: 60 orang x 25 gambar, dua kali muat.
    if (!rateLimit({ key: `survey-image-public:${clientIp(req)}:${token}`, ...PUBLIC_LIMITS.imagePerLink })) {
      fail(429, 'rate_limited', 'Terlalu banyak permintaan. Coba lagi nanti.');
    }
    const context = await resolvePublicContext(token);
    if (!accessPathOpen(context)) fail(404, 'image_not_found', 'Gambar tidak ditemukan.');
    const row = (await imagesForVersion(context.version.id)).find((image) => image.id === pathParam(req, 'imageId'));
    if (!row) fail(404, 'image_not_found', 'Gambar tidak ditemukan.');
    const object = await objectStorage().get(row.storage_key);
    if (!object) fail(404, 'image_not_found', 'Berkas gambar tidak ditemukan.');
    if (object.size !== null && object.size !== row.size_bytes) {
      console.error(`[api] ukuran gambar ${row.id} tidak cocok dengan basis data`);
      fail(409, 'image_mismatch', 'Gambar sedang tidak dapat ditampilkan.');
    }
    res.setHeader('Content-Type', row.mime_type);
    res.setHeader('Content-Length', String(row.size_bytes));
    res.setHeader('Cache-Control', 'private, max-age=300');
    await pipeStoredObject(res, object);
  } catch (error) {
    sendError(res, error);
  }
});
