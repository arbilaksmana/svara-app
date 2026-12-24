import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import type { Response } from 'express';
import { all, get, nowIso, run, withTx } from '../db.ts';
import { allowSurveyCreate, rateLimit, type AuthedRequest } from '../security.ts';
import { enqueueEmail } from '../email-queue.ts';
import { INVITATION_URL_PLACEHOLDER, invitationEmail, recipientEmailOrNull } from '../mailer.ts';
import type { AuditActor } from '../http.ts';
import {
  accessibleSurveys,
  ApiError,
  asBoolean,
  asString,
  audit,
  canExport,
  canExportIndividual,
  canReadAggregate,
  canReadFreeText,
  canReadIndividual,
  canReadSurveyMetadata,
  CSV_BOM,
  CSV_EOL,
  csvDocument,
  csvLine,
  fail,
  newId,
  noticeVersionFor,
  parseLimit,
  requireManageSurvey,
  requireSurvey,
  requireVersion,
  sendError,
  settingsFor,
  sha256Hex,
  stableStringify,
  surveyProfileFor,
  VERSION_COLUMNS,
  versionTextFor,
  type SurveyRow,
  type SurveyText,
  type VersionRow,
} from '../http.ts';
import { summaryFor, summaryForAllVersions } from '../summary.ts';
import { allocateQuestionCodes } from '../question-codes.ts';
import { CONTINUABLE_CLOSE_REASONS, requirePublishableNotice, respondentQuestionSignature } from './public.ts';
import { encryptLinkToken } from '../link-token-crypto.ts';
import { SURVEY_FIELD_LIMIT } from '../survey-field-limits.ts';
import { applyImportReviewAction, importReviewForDraft, moveImportReview, parseImportReview, parseImportReviewAction, reconcileImportScores, saveImportReview } from '../survey-import-review.ts';
import { identitySettingsInput, RESPONDENT_GENDER_LABELS } from '../respondent-identity.ts';
import { identitySchemaFor, type CustomIdentityKey, type IdentityFields, type IdentityValues } from '../identity-schema.ts';
import { sanitizeRichTextInput, sanitizeRichTextOrNull, stripRichText } from '../rich-text.ts';
import { cleanupUnreferencedImageObjects, copySurveyImages, imageObjectKey, imagesForVersion, newImageId, publicImageShape, removeOrphanDraftImages, validateImageUpload, type SurveyImageRow } from '../survey-images.ts';
import { objectStorage, pipeStoredObject } from '../storage.ts';
import { holdUnarchivedSurvey, revokeUnusedInvitations } from '../archived-invitations.ts';
import { withNewInvitationCode } from '../invitation-codes.ts';
import { parseDeadline } from '../deadline.ts';
import {
  createExportArtifact,
  enqueueExportArtifactEmail,
  exportArtifactMaxBytes,
  assertArtifactSize,
} from '../export-artifacts.ts';
import {
  createTechnostressValidator, planTechnostressExport, writeSurveyWorkbook, xlsxTextProblem,
  type WorkbookCell, type WorkbookFormat,
} from '../technostress-xlsx.ts';

type QuestionType = 'likert' | 'short_text' | 'single_choice';

type ExportFormat = 'csv' | 'codebook' | WorkbookFormat;

type VersionDbRow = VersionRow;

interface QuestionDbRow {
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
}

interface OptionDbRow {
  id: string;
  question_id: string;
  ord: number;
  label: string;
  value: number | null;
}

interface OptionInput {
  label: string;
  value: number | null;
}

interface QuestionInput {
  code: string;
  type: QuestionType;
  required: boolean;
  section: string;
  section_key: string;
  label: string;
  hint: string | null;
  group_code: string | null;
  dimension_code: string | null;
  direction: string | null;
  options: OptionInput[];
}

interface ResponseDbRow {
  id: string;
  survey_id: string;
  version_id: string;
  assignment_id: string | null;
  respondent_id: string;
  respondent_email: string | null;
  respondent_name: string | null;
  respondent_gender: string | null;
  respondent_age: number | null;
  respondent_custom: IdentityValues | null;
  collection_mode: string;
  identity_source: string;
  submitted_at: string;
  idempotency_key: string;
}

interface AnswerDbRow {
  response_id: string;
  question_code: string;
  option_id: string | null;
  value: number | null;
  text: string | null;
  skipped: number;
}

export const surveysRouter = Router();

/**
 * Header Accept permintaan apa adanya (dipotong) untuk audit ekspor. Penerima dan tujuan berkas dicatat dari
 * deklarasi pemanggil (`recipient`/`purpose`, KP-03), bukan disimpulkan dari header ini.
 */
function requestAccept(req: AuthedRequest): string | null {
  return req.get('accept')?.slice(0, 200) ?? null;
}

class ExportAborted extends Error {}

interface RunningExport {
  /** Baris audit 'gagal' untuk ekspor yang dipotong shutdown. */
  audit: () => Promise<void>;
  /** Respons yang sudah selesai ditulis per batch terakhir. */
  rows: number;
  aborted: boolean;
  /** Resolver penantian drain yang harus dilepas saat shutdown membatalkan ekspor. */
  onAbort: Set<() => void>;
}

/** Ekspor yang masih mengalir; shutdown memakai daftar ini untuk mencatat berkas terpotong. */
const runningExports = new Set<RunningExport>();

/**
 * PERF-12/NEW-PO-03: `server.close()` tidak menghentikan respons yang sedang mengalir, jadi tanpa ini
 * ekspor berjalan menahan proses sampai batas paksa 5 s. Tandai batal, putus koneksi, lalu catat audit
 * 'gagal' sebelum pool ditutup.
 */
export async function abortRunningExports(): Promise<void> {
  const running = [...runningExports].filter((exportState) => !exportState.aborted);
  for (const exportState of running) {
    exportState.aborted = true;
    for (const release of [...exportState.onAbort]) release();
  }
  await Promise.allSettled(running.map((exportState) => exportState.audit()));
}

/** Respons per batch ekspor. EXPORT_BATCH_SIZE hanya bisa menurunkannya (test memaksa banyak batch). */
const EXPORT_BATCH_SIZE = Math.min(500, Math.max(1, Number.parseInt(process.env.EXPORT_BATCH_SIZE ?? '', 10) || 500));
const XLSX_BATCH_SIZE = Math.min(16, EXPORT_BATCH_SIZE);

function stringOrNull(value: unknown, field: string, max = 2000): string | null {
  if (value === null || value === undefined || value === '') return null;
  return asString(value, field, max);
}

function surveyTitleInput(value: unknown): string {
  if (typeof value !== 'string') fail(422, 'validation_error', 'Judul survei wajib berupa teks.', { field: 'title' });
  const trimmed = value.trim();
  if (trimmed.length > SURVEY_FIELD_LIMIT.title) fail(422, 'validation_error', 'Judul survei maksimal 200 karakter.', { field: 'title', max: SURVEY_FIELD_LIMIT.title });
  return trimmed;
}

/** Batas waktu undangan dinormalisasi ke ISO UTC. Kosong = tanpa batas; tanggal saja = akhir hari itu WIB. */
function invitationExpiresAt(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const at = parseDeadline(raw);
  if (at === null) {
    fail(422, 'validation_error', 'Batas waktu undangan harus tanggal YYYY-MM-DD atau tanggal-waktu ISO-8601 dengan zona waktu.', { field: 'expires_at' });
  }
  if (at <= Date.now()) fail(422, 'validation_error', 'Batas waktu undangan harus di masa depan.', { field: 'expires_at' });
  return new Date(at).toISOString();
}

async function versionRows(surveyId: string): Promise<VersionDbRow[]> {
  return all<VersionDbRow>(`SELECT ${VERSION_COLUMNS} FROM survey_versions WHERE survey_id = ? ORDER BY number`, surveyId);
}

async function questionRows(versionId: string): Promise<QuestionDbRow[]> {
  return all<QuestionDbRow>('SELECT * FROM questions WHERE version_id = ? ORDER BY ord, code', versionId);
}

async function optionRows(questionId: string): Promise<OptionDbRow[]> {
  return all<OptionDbRow>('SELECT * FROM question_options WHERE question_id = ? ORDER BY ord', questionId);
}

interface SerializedQuestion extends Omit<QuestionDbRow, 'required'> {
  order: number;
  required: boolean;
  option_ids: string[];
  options: Array<OptionDbRow & { order: number }>;
}

async function serializeQuestion(row: QuestionDbRow): Promise<SerializedQuestion> {
  const options = await optionRows(row.id);
  return {
    ...row,
    order: row.ord,
    required: row.required === 1,
    option_ids: options.map((option) => option.id),
    options: options.map((option) => ({ ...option, order: option.ord })),
  };
}

async function detailFor(surveyId: string) {
  const survey = await requireSurvey(surveyId);
  const versions = await versionRows(surveyId);
  const versionDetails: Array<VersionDbRow & { question_ids: string[] }> = [];
  const questions: SerializedQuestion[] = [];
  const images = [];
  for (const version of versions) {
    const rows = await questionRows(version.id);
    versionDetails.push({ ...version, question_ids: rows.map((question) => question.id) });
    for (const row of rows) questions.push(await serializeQuestion(row));
    images.push(...(await imagesForVersion(version.id)).map(publicImageShape));
  }
  // Tautan umum hanya untuk survei ini: pemegang izin kelola dapat memulihkan tokennya satu per satu
  // (POST /surveys/:id/public-link/token), bukan dari daftar lintas survei di bootstrap.
  const publicLinks = await all<Record<string, unknown>>(
    'SELECT id, survey_id, version_id, label, status, closed_reason, expires_at, created_at FROM public_links WHERE survey_id = ? ORDER BY created_at DESC',
    surveyId,
  );
  return { survey, versions: versionDetails, questions, images, profile: await surveyProfileFor(survey), publicLinks };
}

/**
 * Kunci baris survei sebelum mengubahnya. Pasangan penanda waktu yang dikirim ke editor harus dibaca di
 * bawah kunci ini: `detailFor` sesudah transaksi bisa sudah memuat simpanan orang lain.
 */
async function lockSurvey(surveyId: string, mode: 'UPDATE' | 'NO KEY UPDATE'): Promise<SurveyRow> {
  const locked = await get<SurveyRow>(`SELECT * FROM surveys WHERE id = ? FOR ${mode}`, surveyId);
  if (!locked) fail(404, 'survey_not_found', 'Survei tidak ditemukan.');
  return locked;
}

function sameSurveyText(left: SurveyText, right: SurveyText): boolean {
  return left.title === right.title && left.purpose === right.purpose
    && left.object_label === right.object_label && left.instructions === right.instructions;
}

/**
 * Bekukan teks versi yang terbit lewat aplikasi rilis lama sebelum teks survei diubah. Tanpa ini, versi itu
 * mengikuti `surveys` dan draf langsung terlihat responden. Dipanggil di bawah kunci survei.
 */
async function freezePublishedText(surveyId: string): Promise<void> {
  await run(
    `UPDATE survey_versions v
        SET title = s.title, purpose = s.purpose, object_label = s.object_label, instructions = s.instructions
       FROM surveys s
      WHERE s.id = v.survey_id AND v.survey_id = ? AND v.published_at IS NOT NULL AND v.title IS NULL`,
    surveyId,
  );
}

/** Kode kosong pada kiriman ulang diisi kode tersimpan di posisi yang sama agar isinya dapat dibandingkan. */
function withStoredCodes(raw: unknown, stored: QuestionInput[]): unknown {
  if (!Array.isArray(raw)) return raw;
  return raw.map((item, index) => {
    if (!item || typeof item !== 'object' || (typeof item.code === 'string' && item.code.trim())) return item;
    return { ...item, code: stored[index]?.code };
  });
}

/** Semua kode yang pernah dipakai survei ini, termasuk draf yang sedang disunting. */
async function questionCodesUsedBySurvey(surveyId: string): Promise<string[]> {
  const rows = await all<{ code: string }>(
    'SELECT DISTINCT UPPER(q.code) AS code FROM questions q JOIN survey_versions v ON v.id = q.version_id WHERE v.survey_id = ?',
    surveyId,
  );
  return rows.map((row) => row.code);
}

function parseQuestions(raw: unknown, reservedCodes: Iterable<string> = []): QuestionInput[] {
  if (!Array.isArray(raw)) fail(422, 'validation_error', 'questions wajib berupa array.');
  if (raw.length > 300) fail(422, 'validation_error', 'Survei maksimal 300 pertanyaan.');
  const allocatedCodes = allocateQuestionCodes(raw, reservedCodes);
  return raw.map((item, index) => {
    if (!item || typeof item !== 'object') fail(422, 'validation_error', `Pertanyaan ${index + 1} tidak valid.`);
    const row = item as Record<string, unknown>;
    const type = typeof row.type === 'string' ? row.type : 'likert';
    if (!['likert', 'short_text', 'single_choice'].includes(type)) {
      fail(422, 'validation_error', `Tipe pertanyaan ${index + 1} tidak dikenal.`);
    }
    const code = allocatedCodes[index]!;
    if (code.length > 40 || !/^[\p{L}\p{N}_-]+$/u.test(code)) {
      fail(
        422,
        'validation_error',
        `Kode pertanyaan ${index + 1} maksimal 40 karakter dan hanya boleh memakai huruf, angka, garis bawah, atau tanda hubung.`,
      );
    }
    const label = typeof row.label === 'string' ? row.label.trim() : '';
    if (label.length > SURVEY_FIELD_LIMIT.questionLabel) fail(422, 'validation_error', `Label pertanyaan ${index + 1} maksimal 1000 karakter.`);
    const section = typeof row.section === 'string' ? row.section.trim() : 'Bagian 1';
    if (section.length > SURVEY_FIELD_LIMIT.section) fail(422, 'validation_error', `Bagian pertanyaan ${index + 1} maksimal 200 karakter.`);
    const rawSectionKey = typeof row.section_key === 'string' ? row.section_key.trim() : '';
    if (rawSectionKey && !/^[A-Za-z0-9_-]{1,80}$/.test(rawSectionKey)) fail(422, 'validation_error', `Kunci bagian pertanyaan ${index + 1} tidak valid.`);
    const sectionKey = rawSectionKey || `sec_${sha256Hex(section).slice(0, 20)}`;
    const optionsRaw = Array.isArray(row.options) ? row.options : [];
    if (optionsRaw.length > 50) fail(422, 'validation_error', `Pertanyaan ${code} maksimal memiliki 50 opsi.`);
    const options: OptionInput[] = optionsRaw.map((option, optionIndex) => {
      if (!option || typeof option !== 'object') fail(422, 'validation_error', `Opsi pada pertanyaan ${code} tidak valid.`);
      const opt = option as Record<string, unknown>;
      const optionLabel = typeof opt.label === 'string' ? opt.label.trim() : '';
      if (optionLabel.length > SURVEY_FIELD_LIMIT.optionLabel) fail(422, 'validation_error', `Label opsi pada pertanyaan ${code} maksimal 300 karakter.`);
      let value: number | null = type === 'single_choice' && opt.value === null ? null : optionIndex + 1;
      if (opt.value !== null && opt.value !== undefined && opt.value !== '') {
        const parsed = typeof opt.value === 'number' ? opt.value : typeof opt.value === 'string' ? Number(opt.value) : Number.NaN;
        if (!Number.isFinite(parsed)) fail(422, 'validation_error', `Nilai opsi pada pertanyaan ${code} harus berupa angka.`);
        value = parsed;
      }
      return { label: optionLabel, value };
    });
    return {
      code,
      type: type as QuestionType,
      required: asBoolean(row.required, false),
      section,
      section_key: sectionKey,
      label,
      hint: sanitizeRichTextOrNull(row.hint, 'hint', SURVEY_FIELD_LIMIT.hint),
      group_code: stringOrNull(row.group_code, 'group_code', 120),
      dimension_code: stringOrNull(row.dimension_code, 'dimension_code', 120),
      direction: stringOrNull(row.direction, 'direction', 20),
      options,
    };
  });
}

async function questionInputsFor(versionId: string): Promise<QuestionInput[]> {
  const rows = await questionRows(versionId);
  return parseQuestions(await Promise.all(rows.map(serializeQuestion)));
}

function instrumentSignature(questions: QuestionInput[]): string {
  return JSON.stringify(questions.map((question) => JSON.stringify([
    question.code,
    question.type,
    question.label,
    question.required,
    question.options.map(({ label, value }) => JSON.stringify([label, value])).sort(),
  ])).sort());
}

/** Urutan ekspor mengikuti Bagian sebagai blok: bagian diurutkan dari kemunculan pertama,
 * lalu pertanyaan di dalamnya mengikuti urutan instrumen. Data lama yang bagiannya berselang-seling
 * tetap terekspor berkelompok tanpa memakai group_code. */
function questionsGroupedBySection<T extends { section: string }>(questions: T[]): T[] {
  const groups = new Map<string, T[]>();
  for (const question of questions) {
    const key = question.section.trim() || 'Bagian 1';
    const group = groups.get(key) ?? [];
    group.push(question);
    groups.set(key, group);
  }
  return [...groups.values()].flat();
}

function validateForPublish(title: string, purpose: string, questions: QuestionInput[]): string[] {
  const errors: string[] = [];
  if (!title.trim()) errors.push('Judul survei wajib diisi.');
  if (!stripRichText(purpose)) errors.push('Tujuan survei wajib diisi.');
  if (questions.length === 0) errors.push('Minimal satu pertanyaan diperlukan.');
  const codes = new Set<string>();
  for (const question of questions) {
    if (!question.label.trim()) errors.push(`Label pertanyaan ${question.code} wajib diisi.`);
    if (!question.section.trim()) errors.push(`Bagian pertanyaan ${question.code} wajib diisi.`);
    if (codes.has(question.code)) errors.push(`Kode pertanyaan ${question.code} duplikat dalam versi ini.`);
    codes.add(question.code);
    if (question.type === 'short_text' && question.options.length > 0) {
      errors.push(`Pertanyaan teks ${question.code} tidak boleh memiliki opsi.`);
    }
    if (question.type !== 'short_text' && question.options.length < 2) {
      errors.push(`Pertanyaan ${question.code} memerlukan minimal dua opsi.`);
    }
    const values = new Set<number>();
    const labels = new Set<string>();
    let duplicateOptionLabel = false;
    for (const [optionIndex, option] of question.options.entries()) {
      if (!option.label.trim() && question.type !== 'likert') errors.push(`Label opsi pada ${question.code} wajib diisi.`);
      const effectiveValue = option.value ?? optionIndex + 1;
      if (!Number.isFinite(effectiveValue)) errors.push(`Nilai opsi pada ${question.code} tidak valid.`);
      if (values.has(effectiveValue)) errors.push(`Nilai opsi ${effectiveValue} duplikat pada ${question.code}.`);
      values.add(effectiveValue);
      const normalizedLabel = option.label.trim().toLowerCase();
      if (normalizedLabel) {
        if (labels.has(normalizedLabel)) duplicateOptionLabel = true;
        labels.add(normalizedLabel);
      }
    }
    if (duplicateOptionLabel) errors.push(`Label opsi kembar pada ${question.code} tidak boleh diulang.`);
  }
  return errors;
}

async function writeDraftQuestions(versionId: string, questions: QuestionInput[]): Promise<void> {
  await run('DELETE FROM questions WHERE version_id = ?', versionId);
  await run('DELETE FROM survey_sections WHERE version_id = ?', versionId);
  const sections = new Map<string, { key: string; name: string; ord: number }>();
  for (const question of questions) {
    if (!sections.has(question.section_key)) sections.set(question.section_key, { key: question.section_key, name: question.section || 'Bagian 1', ord: sections.size + 1 });
  }
  for (const section of sections.values()) {
    await run('INSERT INTO survey_sections (id, version_id, section_key, ord, name) VALUES (?, ?, ?, ?, ?)', newId('sec'), versionId, section.key, section.ord, section.name);
  }
  for (const [index, question] of questions.entries()) {
    const questionId = newId('q');
    await run(
      `INSERT INTO questions (id, version_id, code, ord, type, required, section, section_key, label, hint, group_code, dimension_code, direction)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      questionId,
      versionId,
      question.code,
      index + 1,
      question.type,
      question.required ? 1 : 0,
      question.section || 'Bagian 1',
      question.section_key,
      question.label,
      question.hint,
      question.group_code,
      question.dimension_code,
      question.direction,
    );
    for (const [optionIndex, option] of question.options.entries()) {
      await run(
        'INSERT INTO question_options (id, question_id, ord, label, value) VALUES (?, ?, ?, ?, ?)',
        newId('opt'),
        questionId,
        optionIndex + 1,
        option.label,
        option.value,
      );
    }
  }
}

const DEFAULT_IDENTITY_FIELDS: IdentityFields = { identity_gender_enabled: false, identity_age_enabled: false };
const IMPORT_IDENTITY_FIELDS: IdentityFields = {
  ...DEFAULT_IDENTITY_FIELDS,
  identity_schema: { builtins: { name: 'hidden', email: 'hidden', age: 'hidden', gender: 'hidden' }, custom: [] },
};

async function updateDraftIdentity(versionId: string, fields: IdentityFields): Promise<void> {
  await run(
    "UPDATE survey_versions SET identity_gender_enabled = ?, identity_age_enabled = ?, identity_schema = ? WHERE id = ? AND status = 'draft'",
    fields.identity_gender_enabled, fields.identity_age_enabled, fields.identity_schema ? JSON.stringify(fields.identity_schema) : null, versionId,
  );
}

async function createDraft(surveyId: string, noticeVersion: string, fields: IdentityFields = DEFAULT_IDENTITY_FIELDS): Promise<VersionDbRow> {
  // Kunci baris survei agar dua penyimpanan serentak tidak membuat nomor versi yang sama.
  await get<{ id: string }>('SELECT id FROM surveys WHERE id = ? FOR UPDATE', surveyId);
  const max =
    (await get<{ number: number | null }>('SELECT MAX(number) AS number FROM survey_versions WHERE survey_id = ?', surveyId))
      ?.number ?? 0;
  const id = newId('v');
  const now = nowIso();
  await run(
    'INSERT INTO survey_versions (id, survey_id, number, status, notice_version, published_at, closed_at, identity_gender_enabled, identity_age_enabled, identity_schema) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)',
    id,
    surveyId,
    max + 1,
    'draft',
    noticeVersion,
    fields.identity_gender_enabled,
    fields.identity_age_enabled,
    fields.identity_schema ? JSON.stringify(fields.identity_schema) : null,
  );
  await run('UPDATE surveys SET current_version_id = ?, updated_at = ? WHERE id = ?', id, now, surveyId);
  return {
    id,
    survey_id: surveyId,
    number: max + 1,
    status: 'draft',
    notice_version: noticeVersion,
    published_at: null,
    closed_at: null,
    identity_gender_enabled: fields.identity_gender_enabled,
    identity_age_enabled: fields.identity_age_enabled,
    identity_schema: fields.identity_schema ?? null,
  };
}

/** Versi yang ditampilkan editor; harus sama dengan `editorVersionFor` di klien. `versions` urut nomor naik. */
function editorVersion(versions: VersionDbRow[]): VersionDbRow | undefined {
  return versions.find((version) => version.status === 'draft')
    ?? versions.findLast((version) => version.status === 'published')
    ?? versions.at(-1);
}

async function currentOrDraft(
  surveyId: string,
): Promise<{ draft: VersionDbRow | undefined; published: VersionDbRow | undefined }> {
  const versions = await versionRows(surveyId);
  return {
    draft: versions.find((version) => version.status === 'draft'),
    published: versions.find((version) => version.status === 'published'),
  };
}

/**
 * Kebutuhan bukti persetujuan milik survei (`surveys.consent_required`). Hanya survei organisasi
 * (`organization_id` terisi) yang boleh 'wajib_upload'; survei personal selalu 'tidak'.
 */
const CONSENT_REQUIRED: Record<string, true> = { tidak: true, wajib_upload: true };

function consentRequiredInput(raw: unknown, organizationId: string | null): string {
  if (raw === undefined || raw === null) return 'tidak';
  const value = asString(raw, 'consent_required', 20);
  if (!CONSENT_REQUIRED[value]) {
    fail(422, 'validation_error', "consent_required harus 'tidak' atau 'wajib_upload'.", { field: 'consent_required' });
  }
  if (value === 'wajib_upload' && !organizationId) {
    fail(422, 'consent_required_personal', 'Survei personal selalu tanpa bukti; bukti pendukung hanya untuk survei organisasi.', {
      field: 'consent_required',
    });
  }
  return value;
}

surveysRouter.get('/surveys', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    res.json({ data: await accessibleSurveys(req.account) });
  } catch (error) {
    sendError(res, error);
  }
});

/** Kolom `profiles` yang dibutuhkan baris turunan; nilainya disalin dari sumber profil lingkup. */
interface DerivedProfileRow {
  organization_name: string;
  organization_type: string;
  policy_url: string;
  terms_url: string;
  retention_days: number | null;
  data_request_contact: string | null;
  cross_border_transfer: number | null;
  notice_version: string;
}

/**
 * KP-10 / NEW-PO-04: `surveys.profile_id` masih FK NOT NULL ke `profiles(id)`, tetapi tabel `profiles` adalah
 * warisan deployment: instalasi tanpa seed tidak punya barisnya. Sumber profil survei baru adalah
 * `organizations` (lingkup organisasi) atau `platform_profile` (lingkup platform); baris `profiles` hanya
 * diturunkan dari sumber itu, sekali, dengan id stabil. Profil yang dipilih klien eksplisit berlaku seperti
 * sebelumnya; tanpa pilihan klien, padanan profil legacy (nama + jenis sama) dipakai agar data lama tetap terhubung.
 */
async function surveyProfileIdFor(organizationId: string | null, requestedProfileId: string | null): Promise<string> {
  if (requestedProfileId) {
    const chosen = await get<{ id: string }>('SELECT id FROM profiles WHERE id = ?', requestedProfileId);
    if (!chosen) {
      fail(409, 'profile_missing', 'Profil yang dipilih belum dikonfigurasi. Gunakan profil deployment yang ada.');
    }
    return chosen.id;
  }
  // Lingkup menentukan sumber dan kelengkapannya: profil organisasi atau platform. Baris `profiles` legacy tidak
  // pernah menjadi alasan survei boleh dibuat, jadi instalasi yang sudah lama berjalan pun wajib punya sumbernya.
  const source = organizationId
    ? await get<DerivedProfileRow>(
        `SELECT name AS organization_name, organization_type, policy_url,
                terms_url, retention_days, data_request_contact, cross_border_transfer, notice_version
           FROM organizations WHERE id = ?`,
        organizationId,
      )
    : await get<DerivedProfileRow>(
        `SELECT organization_name, organization_type, policy_url, terms_url, retention_days,
                data_request_contact, cross_border_transfer, notice_version
           FROM platform_profile WHERE id = 'platform'`,
      );
  if (!source) {
    fail(
      409,
      'profile_missing',
      organizationId
        ? 'Profil organisasi belum dikonfigurasi. Lengkapi profil organisasi terlebih dahulu.'
        : 'Profil platform belum dikonfigurasi. Jalankan pnpm admin:bootstrap terlebih dahulu.',
    );
  }
  const id = organizationId ? `p_org_${organizationId}` : 'p_platform';
  // Kompatibilitas data lama: padanan profil legacy (nama + jenis sama) dipakai bila ada; baris turunan yang
  // ditulis kode lama (synthetic_placeholder = 1) tidak ikut dipilih karena itu salinan p_smk/p_perpus.
  const legacy = await get<{ id: string }>(
    `SELECT id FROM profiles WHERE id = ? OR (organization_name = ? AND organization_type = ?)
     ORDER BY (id = ?) DESC, (synthetic_placeholder = 0) DESC, id LIMIT 1`,
    id,
    source.organization_name,
    source.organization_type,
    id,
  );
  if (legacy) return legacy.id;
  // `synthetic_placeholder = 1` menandai baris turunan: nilai profil efektif tetap dibaca dari sumber lingkup.
  await run(
    `INSERT INTO profiles (id, organization_name, organization_type,
       policy_url, terms_url, retention_days, data_request_contact, cross_border_transfer, notice_version,
       synthetic_placeholder)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
     ON CONFLICT (id) DO NOTHING`,
    id,
    source.organization_name,
    source.organization_type,
    source.policy_url,
    source.terms_url,
    source.retention_days,
    source.data_request_contact,
    source.cross_border_transfer,
    source.notice_version,
  );
  return id;
}

function importPlainRichText(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replace(/\r\n?|\n/gu, '<br>');
}

function importedDraft(body: Record<string, unknown>) {
  const { questions: raw } = body;
  if (!Array.isArray(raw)) fail(422, 'validation_error', 'Daftar pertanyaan impor tidak valid.');
  if (raw.length > 300) fail(422, 'validation_error', 'Survei maksimal 300 pertanyaan.');
  const questions = parseQuestions(raw.map((item, index) => {
    if (!item || typeof item !== 'object' || !['short_text', 'single_choice', 'likert'].includes(item.type)) {
      fail(422, 'validation_error', `Pilih tipe pertanyaan ${index + 1}.`);
    }
    const options = Array.isArray(item.options) ? item.options : [];
    if (options.length > 50) fail(422, 'validation_error', `Pertanyaan ${index + 1} maksimal memiliki 50 opsi.`);
    if (item.type === 'likert' && options.some((option: unknown) =>
      !option || typeof option !== 'object' || !('value' in option) || typeof option.value !== 'number' || !Number.isFinite(option.value))) {
      fail(422, 'validation_error', `Isi nilai angka pada setiap pilihan skala di pertanyaan ${index + 1}.`);
    }
    return {
      type: item.type, label: item.label, section: item.section, required: item.required, hint: importPlainRichText(item.hint),
      options: options.map((option: unknown) => option && typeof option === 'object' && 'label' in option
        ? { label: option.label, value: 'value' in option ? option.value ?? null : null } : option),
    };
  }));
  for (const [index, question] of questions.entries()) {
    if (!question.label) fail(422, 'validation_error', `Isi teks pertanyaan ${index + 1}.`);
    if (question.type === 'short_text' ? question.options.length : question.options.length < 2) {
      fail(422, 'validation_error', `Periksa jumlah pilihan untuk pertanyaan ${index + 1}.`);
    }
    const labels = question.options.map((option) => option.label.toLocaleLowerCase('id'))
      .filter((label) => question.type !== 'likert' || label);
    if (labels.some((label) => !label) || new Set(labels).size < labels.length) {
      fail(422, 'validation_error', `Isi label pilihan yang berbeda di pertanyaan ${index + 1}.`);
    }
    const values = question.options.flatMap((option) => option.value === null ? [] : [option.value]);
    if (new Set(values).size < values.length) fail(422, 'validation_error', `Nilai pilihan tidak boleh berulang di pertanyaan ${index + 1}.`);
  }
  return {
    questions,
    purpose: sanitizeRichTextInput(importPlainRichText(body.purpose ?? ''), 'purpose', SURVEY_FIELD_LIMIT.purpose),
    objectLabel: asString(body.object_label ?? '', 'object_label', SURVEY_FIELD_LIMIT.objectLabel),
    instructions: sanitizeRichTextInput(importPlainRichText(body.instructions ?? ''), 'instructions', SURVEY_FIELD_LIMIT.instructions),
  };
}

async function respondCreateDraft(req: AuthedRequest, res: Response, fromImport: boolean) {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    if (req.account.role !== 'creator') fail(403, 'forbidden_role', 'Hanya pembuat survei yang dapat membuat survei.');
    if (!fromImport && !allowSurveyCreate(req.account.id)) {
      fail(429, 'rate_limited', 'Terlalu banyak survei dibuat dalam satu jam. Coba lagi nanti.');
    }
    const titleInput = surveyTitleInput(req.body?.title ?? '');
    if (fromImport && req.body?.confirmed !== true) fail(422, 'confirmation_required', 'Konfirmasi bahwa Anda ingin membuat draf baru dari hasil impor.');
    if (fromImport && !titleInput) fail(422, 'validation_error', 'Isi judul survei sebelum membuat draf.');
    const instrument = fromImport ? importedDraft(req.body) : null;
    const importReview = instrument ? parseImportReview(req.body?.import_review, instrument.questions) : null;
    const identity = identitySettingsInput({ identity_schema: req.body?.identity_schema }, fromImport ? IMPORT_IDENTITY_FIELDS : DEFAULT_IDENTITY_FIELDS);
    const title = titleInput || 'Survei baru';
    // owner_scope menentukan siapa pemilik lingkup survei, bukan sekadar label.
    const rawScope = req.body?.owner_scope;
    if (rawScope !== undefined && rawScope !== 'individual' && rawScope !== 'organization') {
      fail(422, 'validation_error', "owner_scope harus 'individual' atau 'organization'.");
    }
    const ownerScope: 'individual' | 'organization' = rawScope === 'organization' ? 'organization' : 'individual';
    if (ownerScope === 'organization' && !req.account.organization_id) {
      fail(403, 'forbidden_scope', 'Akun ini tidak terikat organisasi.');
    }
    const organizationId = ownerScope === 'organization' ? req.account.organization_id : null;
    const consentRequired = consentRequiredInput(req.body?.consent_required, organizationId);
    const requestedProfileId = typeof req.body?.profile_id === 'string' && req.body.profile_id
      ? req.body.profile_id
      : null;
    // Profil lingkup diperiksa sebelum transaksi, sehingga 409 menyebut profil hilang, bukan notice_source_missing.
    const profileId = await surveyProfileIdFor(organizationId, requestedProfileId);
    // notice_version tidak diambil dari profiles: sumbernya mengikuti owner_scope.
    const notice = await noticeVersionFor(organizationId);
    const id = newId('s');
    const now = nowIso();
    await withTx(async () => {
      await run(
        `INSERT INTO surveys (id, owner_id, profile_id, title, purpose, object_label, instructions, status, created_at, updated_at, current_version_id, organization_id, consent_required)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, NULL, ?, ?)`,
        id,
        req.account!.id,
        profileId,
        title,
        instrument?.purpose ?? '',
        instrument?.objectLabel ?? '',
        instrument?.instructions ?? '',
        now,
        now,
        organizationId,
        consentRequired,
      );
      await run('INSERT INTO survey_settings (survey_id, allow_results, allow_individual) VALUES (?, 1, 0)', id);
      const draft = await createDraft(id, notice.notice_version, identity);
      if (instrument) await writeDraftQuestions(draft.id, instrument.questions);
      if (importReview) await saveImportReview(draft.id, importReview);
    });
    await audit(req, 'Buat survei', id, 'berhasil', { owner_scope: ownerScope, notice_source: notice.source, ...(fromImport ? { source: 'instrument_import' } : {}) });
    res.status(201).json({ data: await detailFor(id) });
  } catch (error) {
    if (fromImport && !(error instanceof ApiError)) {
      console.error('[api] unable to create draft from instrument');
      res.status(500).json({ code: 'internal_error', error: 'Draf tidak dapat dibuat. Muat ulang daftar survei sebelum mencoba lagi.' });
    } else sendError(res, error);
  }
}

surveysRouter.post('/surveys', (req: AuthedRequest, res) => respondCreateDraft(req, res, false));
surveysRouter.post('/surveys/import-draft', (req: AuthedRequest, res) => respondCreateDraft(req, res, true));

surveysRouter.get('/surveys/:id/import-review', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    const survey = await requireManageSurvey(req.account, req.params.id);
    res.set('Cache-Control', 'no-store').json({ data: await importReviewForDraft(survey.id) });
  } catch (error) {
    sendError(res, error);
  }
});

surveysRouter.patch('/surveys/:id/import-review', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    const survey = await requireManageSurvey(req.account, req.params.id);
    const change = parseImportReviewAction(req.body);
    const review = await withTx(async () => {
      await get('SELECT id FROM surveys WHERE id = ? FOR UPDATE', survey.id);
      return applyImportReviewAction(survey.id, change);
    });
    res.set('Cache-Control', 'no-store').json({ data: review });
  } catch (error) {
    sendError(res, error);
  }
});

surveysRouter.get('/surveys/:id', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    const survey = await requireSurvey(req.params.id);
    if (!(await canReadSurveyMetadata(req.account, survey))) {
      fail(403, 'forbidden_survey', 'Anda tidak memiliki akses ke survei ini.');
    }
    res.json({ data: await detailFor(survey.id) });
  } catch (error) {
    sendError(res, error);
  }
});

/** `PUT /surveys/:id` mengganti seluruh isi draf, jadi bidang yang tidak dikirim berarti kiriman yang tidak utuh. */
const SURVEY_CONTENT_FIELDS = ['title', 'purpose', 'object_label', 'instructions', 'questions'] as const;

surveysRouter.put('/surveys/:id', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    const survey = await requireManageSurvey(req.account, req.params.id);
    const missing = SURVEY_CONTENT_FIELDS.filter((field) => req.body?.[field] === undefined || req.body[field] === null);
    if (missing.length > 0) {
      console.warn(`[api] simpan survei ${survey.id} ditolak; bidang tidak dikirim: ${missing.join(', ')}`);
      fail(422, 'incomplete_survey', 'Perubahan belum tersimpan karena isinya tidak lengkap. Muat ulang halaman, lalu coba lagi.', { fields: missing });
    }
    const text: SurveyText = {
      title: surveyTitleInput(req.body.title),
      purpose: sanitizeRichTextInput(req.body.purpose, 'purpose', SURVEY_FIELD_LIMIT.purpose),
      object_label: asString(req.body.object_label, 'object_label', SURVEY_FIELD_LIMIT.objectLabel),
      instructions: sanitizeRichTextInput(req.body.instructions, 'instructions', SURVEY_FIELD_LIMIT.instructions),
    };
    const baseUpdatedAt = typeof req.body?.base_updated_at === 'string' ? req.body.base_updated_at : null;
    if (!rateLimit({ key: `survey-save:${req.account.id}`, limit: 600, windowMs: 60 * 1000 })) {
      fail(429, 'rate_limited', 'Penyimpanan terlalu sering. Tunggu sebentar lalu coba lagi.');
    }
    const notice = await noticeVersionFor(survey.organization_id);
    const preview = req.query.preview === 'true';
    let importReviewChanged = false;
    let orphanImageKeys: string[] = [];
    const { instrumentChange, revision } = await withTx(async () => {
      const locked = await lockSurvey(survey.id, 'UPDATE');
      const stale = baseUpdatedAt !== null && locked.updated_at !== baseUpdatedAt;
      const versions = await versionRows(survey.id);
      const draft = versions.find((version) => version.status === 'draft');
      // Versi yang sudah ditutup tetap menjadi acuan bila survei pernah terbit.
      const published = versions.findLast((version) => version.published_at !== null);
      const source = editorVersion(versions);
      // Draf yang ikut tertutup saat survei diarsipkan; suntingan berikutnya melanjutkan draf itu.
      const archivedDraft = source?.status === 'closed' && source.published_at === null ? source : undefined;
      const storedQuestions = source ? await questionInputsFor(source.id) : [];
      const baseline = published && published.id !== source?.id ? await questionInputsFor(published.id) : storedQuestions;
      const rawQuestions = stale ? withStoredCodes(req.body.questions, storedQuestions) : req.body.questions;
      const questions = parseQuestions(rawQuestions, await questionCodesUsedBySurvey(survey.id));
      const signature = instrumentSignature(questions);
      const changed = signature !== instrumentSignature(baseline);
      let affectedResponses = 0;
      if (changed) {
        const counts = await all<{ version_id: string; count: number }>(
          `SELECT r.version_id, COUNT(*) AS count FROM responses r
           JOIN survey_versions v ON v.id = r.version_id
           WHERE r.survey_id = ? AND v.published_at IS NOT NULL GROUP BY r.version_id`,
          survey.id,
        );
        for (const row of counts) {
          const previous = row.version_id === published?.id ? baseline : await questionInputsFor(row.version_id);
          if (signature !== instrumentSignature(previous)) affectedResponses += row.count;
        }
      }
      const change = { changed, affectedResponses };
      const currentFields = source ?? DEFAULT_IDENTITY_FIELDS;
      const fields = identitySettingsInput(req.body ?? {}, currentFields);
      const identityChanged = stableStringify(identitySchemaFor(fields)) !== stableStringify(identitySchemaFor(currentFields));
      const questionsChanged = JSON.stringify(questions) !== JSON.stringify(storedQuestions);
      // Versi terbit yang sudah ditutup tidak dilanjutkan sebagai draf hanya karena teksnya berubah.
      const textChanged = (locked.status === 'published' || archivedDraft !== undefined) && !sameSurveyText(text, source ? await versionTextFor(source.id) : locked);
      // Kiriman yang isinya persis sama dengan isi server adalah ulangan dari simpan yang balasannya hilang;
      // tidak ada pekerjaan orang lain yang tertimpa.
      if (stale && (questionsChanged || identityChanged || !sameSurveyText(text, locked))) {
        fail(409, 'survey_conflict', 'Survei sudah berubah di sesi lain. Muat ulang sebelum melanjutkan.');
      }
      if (preview) return { instrumentChange: change };
      let target = source;
      const retainedCodes = new Set<string>();
      const copiedFrom = new Map<string, string>();
      if (Array.isArray(rawQuestions)) for (const [index, item] of rawQuestions.entries()) {
        const code = typeof item.code === 'string' ? item.code.trim().toUpperCase() : '';
        const origin = typeof item.copied_from_code === 'string' ? item.copied_from_code.trim().toUpperCase() : '';
        if (code) retainedCodes.add(code);
        else if (origin) copiedFrom.set(questions[index].code, origin);
      }
      if (draft) {
        if (identityChanged) await updateDraftIdentity(draft.id, fields);
        if (questionsChanged) {
          importReviewChanged = await reconcileImportScores(draft.id, storedQuestions, questions, retainedCodes, copiedFrom);
          await writeDraftQuestions(draft.id, questions);
        }
        orphanImageKeys = await removeOrphanDraftImages(draft.id);
      } else if (questionsChanged || identityChanged || textChanged) {
        target = await createDraft(survey.id, notice.notice_version, identityChanged ? fields : currentFields);
        await writeDraftQuestions(target.id, questions);
        if (source) await copySurveyImages(source.id, target.id, survey.id);
        if (archivedDraft && await moveImportReview(archivedDraft.id, target.id)) {
          await reconcileImportScores(target.id, storedQuestions, questions, retainedCodes, copiedFrom);
          importReviewChanged = true;
        }
      }
      const status = locked.status === 'published' || locked.status === 'closed' ? locked.status : target?.status === 'draft' ? 'draft' : locked.status;
      // Kiriman ulang tidak mengubah apa pun, jadi penanda waktu tetap agar sesi lain tidak ikut bentrok.
      const now = stale ? locked.updated_at : nowIso();
      await freezePublishedText(survey.id);
      await run(
        'UPDATE surveys SET title = ?, purpose = ?, object_label = ?, instructions = ?, status = ?, updated_at = ?, current_version_id = ? WHERE id = ?',
        text.title,
        text.purpose,
        text.object_label,
        text.instructions,
        status,
        now,
        target?.id ?? locked.current_version_id,
        survey.id,
      );
      return { instrumentChange: change, revision: { previous_updated_at: locked.updated_at, updated_at: now } };
    });
    if (orphanImageKeys.length > 0) await cleanupUnreferencedImageObjects(orphanImageKeys);
    if (!preview) await audit(req, 'Simpan draf', survey.id, 'berhasil');
    res.json({ data: { ...await detailFor(survey.id), instrumentChange, ...(revision && { revision }), ...(importReviewChanged ? { importReviewChanged } : {}) } });
  } catch (error) {
    sendError(res, error);
  }
});

surveysRouter.post('/surveys/:id/duplicate', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    if (req.account.role !== 'creator') fail(403, 'forbidden_role', 'Hanya pembuat survei yang dapat membuat survei.');
    // Duplikat membuat survei baru, jadi dihitung dalam ember yang sama dengan POST /surveys.
    if (!rateLimit({ key: `survey-create:${req.account.id}`, limit: 30, windowMs: 60 * 60 * 1000 })) {
      fail(429, 'rate_limited', 'Terlalu banyak survei dibuat dalam satu jam. Coba lagi nanti.');
    }
    const source = await requireManageSurvey(req.account, req.params.id);
    const sourceVersion = source.current_version_id
      ? await requireVersion(source.current_version_id)
      : (await versionRows(source.id))[0];
    if (!sourceVersion) fail(409, 'no_version', 'Survei sumber belum memiliki versi.');
    // BF-05: salinan memakai notice yang berlaku di sumber kebijakan survei ini sekarang, bukan versi
    // notice yang tersimpan pada versi sumber. Versi tanpa notice ditolak seperti publish.
    const notice = await noticeVersionFor(source.organization_id);
    await requirePublishableNotice(source, notice.notice_version);
    const sourceSettings = await settingsFor(source.id);
    const id = newId('s');
    const now = nowIso();
    await withTx(async () => {
      // Tahan simpan draf sumber agar berkas gambar yang sedang disalin tidak keburu dibersihkan.
      await get('SELECT id FROM surveys WHERE id = ? FOR SHARE', source.id);
      await run(
        `INSERT INTO surveys (id, owner_id, profile_id, title, purpose, object_label, instructions, status, created_at, updated_at, current_version_id, organization_id, consent_required)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, NULL, ?, ?)`,
        id,
        req.account!.id,
        source.profile_id,
        `${source.title} (salinan)`,
        source.purpose,
        source.object_label,
        source.instructions,
        now,
        now,
        source.organization_id,
        source.consent_required,
      );
      await run(
        'INSERT INTO survey_settings (survey_id, allow_results, allow_individual) VALUES (?, ?, ?)',
        id,
        sourceSettings?.allow_results ?? 1,
        sourceSettings?.allow_individual ?? 0,
      );
      const draft = await createDraft(id, notice.notice_version, sourceVersion);
      const questions = await questionRows(sourceVersion.id);
      const copies: QuestionInput[] = [];
      for (const question of questions) {
        copies.push({
          code: question.code,
          type: question.type,
          required: question.required === 1,
          section: question.section,
          section_key: question.section_key,
          label: question.label,
          hint: question.hint,
          group_code: question.group_code,
          dimension_code: question.dimension_code,
          direction: question.direction,
          options: (await optionRows(question.id)).map((option) => ({ label: option.label, value: option.value })),
        });
      }
      await writeDraftQuestions(draft.id, copies);
      await copySurveyImages(sourceVersion.id, draft.id, id);
    });
    await audit(req, 'Salin survei', id, 'berhasil', { source: source.id });
    res.status(201).json({ data: await detailFor(id) });
  } catch (error) {
    sendError(res, error);
  }
});

/** Menutup versi terbit; masa hidup tautan dikelola terpisah menurut aksi survei. */
async function closePublishedVersions(
  surveyId: string,
  now: string,
  _reason: (typeof CONTINUABLE_CLOSE_REASONS)[number],
): Promise<Array<{ number: number }>> {
  return all<{ number: number }>(
    `UPDATE survey_versions SET status = 'closed', closed_at = ?
      WHERE survey_id = ? AND status = 'published'
      RETURNING number`,
    now,
    surveyId,
  );
}

interface PublicLinkCandidate {
  id: string;
  status: string;
  closed_reason: string | null;
  expires_at: string | null;
  created_at: string;
}

function linkExpired(row: PublicLinkCandidate): boolean {
  return row.expires_at !== null && Date.parse(row.expires_at) < Date.now();
}

/**
 * Aktifkan tepat satu tautan kanonik untuk versi yang baru terbit. Token kanonik tidak berubah lintas
 * publish; baris superseded/closed lama hanya menjadi alias. Arsip dan rotasi tetap memutus token lama.
 * Mengembalikan token mentah hanya saat tautan baru dibuat.
 */
async function activatePublicLinkForVersion(
  survey: { id: string; title: string },
  versionId: string,
  now: string,
): Promise<string | null> {
  const rows = await all<PublicLinkCandidate>(
    'SELECT id, status, closed_reason, expires_at, created_at FROM public_links WHERE survey_id = ? ORDER BY created_at DESC, id DESC',
    survey.id,
  );
  const active = rows.find((row) => row.status === 'active');
  if (active && !linkExpired(active)) {
    await run(
      "UPDATE public_links SET version_id = ?, status = 'active', closed_reason = NULL WHERE id = ?",
      versionId,
      active.id,
    );
    return null;
  }
  if (active) {
    await run("UPDATE public_links SET status = 'expired' WHERE id = ?", active.id);
  }
  const reusable = rows.find((row) =>
    row.id !== active?.id &&
    row.status === 'closed' &&
    CONTINUABLE_CLOSE_REASONS.some((reason) => reason === row.closed_reason) &&
    !linkExpired(row),
  );
  if (reusable) {
    await run(
      "UPDATE public_links SET version_id = ?, status = 'active', closed_reason = NULL WHERE id = ?",
      versionId,
      reusable.id,
    );
    return null;
  }
  const publicToken = `pl_${randomBytes(12).toString('base64url')}`;
  await run(
    `INSERT INTO public_links (id, survey_id, version_id, token_hash, token_ciphertext, label, status, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'active', NULL, ?)`,
    newId('pl'),
    survey.id,
    versionId,
    sha256Hex(publicToken),
    encryptLinkToken(publicToken),
    `Tautan umum · ${survey.title}`,
    now,
  );
  return publicToken;
}

surveysRouter.post('/surveys/:id/publish', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    const survey = await requireManageSurvey(req.account, req.params.id);
    const { draft, publicToken, revision } = await withTx(async () => {
      // Serialkan transisi survei tanpa menghalangi FK kiriman ke survei.
      const locked = await lockSurvey(survey.id, 'NO KEY UPDATE');
      const { draft } = await currentOrDraft(survey.id);
      if (!draft) fail(409, 'no_draft', 'Tidak ada draf untuk diterbitkan.');
      const questionRowsForDraft = await questionRows(draft.id);
      const questions: QuestionInput[] = [];
      for (const question of questionRowsForDraft) {
        questions.push({
          code: question.code,
          type: question.type,
          required: question.required === 1,
          section: question.section,
          section_key: question.section_key,
          label: question.label,
          hint: question.hint,
          group_code: question.group_code,
          dimension_code: question.dimension_code,
          direction: question.direction,
          options: (await optionRows(question.id)).map((option) => ({ label: option.label, value: option.value })),
        });
      }
      const errors = validateForPublish(locked.title, locked.purpose, questions);
      if (errors.length > 0) fail(422, 'publish_blocked', 'Draf belum memenuhi syarat publikasi.', { errors });
      await requirePublishableNotice(survey, draft.notice_version);
      const now = nowIso();
      await closePublishedVersions(survey.id, now, 'superseded');
      await run(
        "UPDATE survey_versions SET status = 'published', published_at = ?, title = ?, purpose = ?, object_label = ?, instructions = ? WHERE id = ?",
        now, locked.title, locked.purpose, locked.object_label, locked.instructions, draft.id,
      );
      await run('DELETE FROM survey_import_reviews WHERE version_id = ?', draft.id);
      await run('UPDATE surveys SET status = ?, current_version_id = ?, updated_at = ? WHERE id = ?', 'published', draft.id, now, survey.id);
      const publicToken = await activatePublicLinkForVersion(locked, draft.id, now);
      return { draft, publicToken, revision: { previous_updated_at: locked.updated_at, updated_at: now } };
    });
    await audit(req, 'Publikasi versi', `${survey.id} · v${draft.number}`, 'berhasil');
    res.json({
      data: {
        version: (await versionRows(survey.id)).find((version) => version.id === draft.id),
        // `tokenPending: true` berarti tautan umum sudah ada dan tokennya tidak dapat dibaca balik
        // (SEC-10); UI mencetak ulang lewat POST /surveys/:id/public-link/token.
        publicLink: publicToken
          ? { token: publicToken, url: `/s/${publicToken}`, tokenPending: false }
          : { token: null, url: null, tokenPending: true },
        detail: { ...await detailFor(survey.id), revision },
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

surveysRouter.post('/surveys/:id/versions/:versionId/restore', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    const survey = await requireManageSurvey(req.account, req.params.id);
    const versionId = typeof req.params.versionId === 'string' ? req.params.versionId : '';
    const source = await get<VersionDbRow>(
      `SELECT ${VERSION_COLUMNS} FROM survey_versions WHERE id = ? AND survey_id = ? AND published_at IS NOT NULL`,
      versionId,
      survey.id,
    );
    if (!source) fail(404, 'version_not_found', 'Versi terbit tidak ditemukan untuk survei ini.');
    const baseUpdatedAt = typeof req.body?.base_updated_at === 'string' ? req.body.base_updated_at : null;
    let replacedImageKeys: string[] = [];
    const draft = await withTx(async () => {
      const locked = await get<{ updated_at: string }>('SELECT updated_at FROM surveys WHERE id = ? FOR UPDATE', survey.id);
      if (baseUpdatedAt && locked?.updated_at !== baseUpdatedAt) {
        fail(409, 'survey_conflict', 'Survei sudah berubah di sesi lain. Muat ulang sebelum melanjutkan.');
      }
      const questions = await questionInputsFor(source.id);
      const { draft: existingDraft } = await currentOrDraft(survey.id);
      const target = existingDraft ?? await createDraft(survey.id, source.notice_version, source);
      if (existingDraft) {
        replacedImageKeys = (await all<{ storage_key: string }>('SELECT storage_key FROM survey_images WHERE version_id = ?', target.id)).map((row) => row.storage_key);
        await updateDraftIdentity(target.id, source);
      }
      await writeDraftQuestions(target.id, questions);
      await copySurveyImages(source.id, target.id, survey.id);
      await freezePublishedText(survey.id);
      const text = await versionTextFor(source.id);
      await run(
        'UPDATE surveys SET title = ?, purpose = ?, object_label = ?, instructions = ?, updated_at = ?, current_version_id = ? WHERE id = ?',
        text.title, text.purpose, text.object_label, text.instructions, nowIso(), target.id, survey.id,
      );
      return target;
    });
    if (replacedImageKeys.length > 0) await cleanupUnreferencedImageObjects(replacedImageKeys);
    await audit(req, 'Kembalikan versi ke draf', `${survey.id} · v${source.number}`, 'berhasil', { draft_version_id: draft.id });
    res.json({ data: await detailFor(survey.id) });
  } catch (error) {
    sendError(res, error);
  }
});

surveysRouter.post('/surveys/:id/close', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    const survey = await requireManageSurvey(req.account, req.params.id);
    const { published, revision } = await withTx(async () => {
      const locked = await lockSurvey(survey.id, 'NO KEY UPDATE');
      const now = nowIso();
      const closedVersions = await closePublishedVersions(survey.id, now, 'closed');
      if (closedVersions.length === 0) fail(409, 'no_published_version', 'Tidak ada versi terbit untuk ditutup.');
      await run("UPDATE public_links SET status = 'closed', closed_reason = 'closed' WHERE survey_id = ? AND status = 'active'", survey.id);
      await run('UPDATE surveys SET status = ?, updated_at = ? WHERE id = ?', 'closed', now, survey.id);
      return { published: closedVersions, revision: { previous_updated_at: locked.updated_at, updated_at: now } };
    });
    await audit(req, 'Tutup versi', `${survey.id} · ${published.map(({ number }) => `v${number}`).join(', ')}`, 'berhasil');
    res.json({ data: { ...await detailFor(survey.id), revision } });
  } catch (error) {
    sendError(res, error);
  }
});

surveysRouter.post('/surveys/:id/archive', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    const survey = await requireManageSurvey(req.account, req.params.id);
    const revision = await withTx(async () => {
      const locked = await lockSurvey(survey.id, 'NO KEY UPDATE');
      const now = nowIso();
      await run('UPDATE surveys SET status = ?, updated_at = ? WHERE id = ?', 'archived', now, survey.id);
      await run(
        "UPDATE survey_versions SET status = 'closed', closed_at = COALESCE(closed_at, ?) WHERE survey_id = ? AND status IN ('draft','published')",
        now,
        survey.id,
      );
      // Tautan terbuka, dan tautan tertutup yang masih boleh di-remap (superseded/closed), ditandai
      // 'archived' agar terbit ulang tidak menghidupkannya. revoked/expired/used adalah keputusan
      // eksplisit pengelola atau hasil kedaluwarsa dan tidak boleh ditimpa.
      await run(
        `UPDATE public_links SET status = 'closed', closed_reason = 'archived'
          WHERE survey_id = ? AND (status = 'active' OR (status = 'closed' AND closed_reason IN (${CONTINUABLE_CLOSE_REASONS.map(() => '?').join(', ')})))`,
        survey.id,
        ...CONTINUABLE_CLOSE_REASONS,
      );
      await revokeUnusedInvitations(survey.id, now);
      return { previous_updated_at: locked.updated_at, updated_at: now };
    });
    await audit(req, 'Arsipkan survei', survey.id, 'berhasil');
    res.json({ data: { ...await detailFor(survey.id), revision } });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * Hapus draf yang belum pernah terbit. Baris turunan ikut terhapus lewat ON DELETE CASCADE;
 * survei yang pernah punya jejak responden atau publikasi tidak boleh hilang tanpa jejak.
 */
surveysRouter.delete('/surveys/:id', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    const survey = await requireManageSurvey(req.account, req.params.id);
    await withTx(async () => {
      // Kunci baris survei agar publish yang bersamaan tidak dapat menambah versi terbit di tengah penghapusan.
      await get('SELECT id FROM surveys WHERE id = ? FOR UPDATE', survey.id);
      const everPublished = await get<{ id: string }>(
        'SELECT id FROM survey_versions WHERE survey_id = ? AND published_at IS NOT NULL LIMIT 1',
        survey.id,
      );
      if (everPublished) {
        fail(409, 'survey_not_deletable', 'Survei yang pernah terbit tidak dapat dihapus. Arsipkan survei untuk menyembunyikannya dari daftar.');
      }
      for (const table of ['responses', 'invitations', 'assignments', 'public_links', 'consent_records']) {
        const row = await get<{ id: string }>(`SELECT id FROM ${table} WHERE survey_id = ? LIMIT 1`, survey.id);
        if (row) {
          fail(409, 'survey_not_deletable', 'Survei yang sudah memiliki data responden atau tautan tidak dapat dihapus. Arsipkan survei untuk menyembunyikannya dari daftar.');
        }
      }
      await run('DELETE FROM surveys WHERE id = ?', survey.id);
    });
    await audit(req, 'Hapus draf survei', `${survey.id} · ${survey.title}`, 'berhasil');
    res.status(204).end();
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * Pulihkan survei arsip menjadi closed. Versi tetap ditutup; tautan dengan closed_reason 'archived' dan
 * undangan dengan revoked_reason 'survey_archived' tidak dihidupkan kembali. Creator dapat mengubah isi lalu menerbitkan versi baru.
 */
surveysRouter.post('/surveys/:id/restore', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    const survey = await requireManageSurvey(req.account, req.params.id);
    if (survey.status !== 'archived') fail(409, 'survey_not_archived', 'Hanya survei yang diarsipkan yang dapat dipulihkan.');
    await run('UPDATE surveys SET status = ?, updated_at = ? WHERE id = ?', 'closed', nowIso(), survey.id);
    await audit(req, 'Pulihkan survei', survey.id, 'berhasil');
    res.json({ data: await detailFor(survey.id) });
  } catch (error) {
    sendError(res, error);
  }
});

surveysRouter.post('/surveys/:id/invitations', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    if (!rateLimit({ key: `invitation-create:${req.account.id}`, limit: 300, windowMs: 60 * 60 * 1000 })) {
      fail(429, 'rate_limited', 'Terlalu banyak undangan dibuat dalam satu jam. Coba lagi nanti.');
    }
    const survey = await requireManageSurvey(req.account, req.params.id);
    const published = (await versionRows(survey.id)).find((version) => version.status === 'published');
    if (!published) fail(409, 'no_published_version', 'Terbitkan versi sebelum membuat undangan.');
    const label = asString(req.body?.label ?? '', 'label', 200);
    if (!label) fail(422, 'validation_error', 'Nama kelompok penerima wajib diisi.');
    const expiresAt = invitationExpiresAt(req.body?.expires_at);
    const rawRecipient = req.body?.recipient_email;
    if (rawRecipient !== undefined && rawRecipient !== null && String(rawRecipient).trim() !== '' && !recipientEmailOrNull(rawRecipient)) {
      fail(422, 'validation_error', 'Email penerima undangan tidak valid.');
    }
    const recipientEmail = recipientEmailOrNull(rawRecipient);
    const assignmentId = newId('a');
    const invitationId = newId('inv');
    const token = randomBytes(18).toString('base64url');
    const tokenCiphertext = encryptLinkToken(token);
    if (recipientEmail && !tokenCiphertext) {
      console.error('[api] email undangan ditolak: PUBLIC_LINK_TOKEN_KEY belum diatur, jadi tautan tidak dapat dibuka saat pengiriman');
      fail(503, 'email_token_unavailable', 'Email undangan belum bisa dikirim. Kosongkan email, lalu bagikan tautan undangannya sendiri.');
    }
    const code = await withNewInvitationCode('UND', (code) => withTx(async () => {
      await holdUnarchivedSurvey(survey.id);
      await run(
        'INSERT INTO assignments (id, survey_id, version_id, label, participant_ref) VALUES (?, ?, ?, ?, ?)',
        assignmentId,
        survey.id,
        published.id,
        label,
        `lokal-${randomBytes(3).toString('hex')}`,
      );
      await run(
        `INSERT INTO invitations (id, assignment_id, survey_id, version_id, code, token_hash, token_ciphertext, status, expires_at, used_at, revoked_at, created_at, recipient_email)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, NULL, NULL, ?, ?)`,
        invitationId,
        assignmentId,
        survey.id,
        published.id,
        code,
        sha256Hex(token),
        tokenCiphertext,
        expiresAt,
        nowIso(),
        recipientEmail,
      );
      if (recipientEmail) {
        // Body antrean memakai placeholder URL. Worker membuka token_ciphertext tepat sebelum
        // pengiriman, jadi token mentah tidak pernah disimpan di email_outbox.
        const { title: surveyTitle } = await versionTextFor(published.id);
        const content = invitationEmail({ surveyTitle, label, invitationId, invitationUrl: INVITATION_URL_PLACEHOLDER, code, expiresAt });
        await enqueueEmail({
          kind: 'invitation',
          recipientEmail,
          subject: content.subject,
          text: content.text,
          html: content.html,
          surveyId: survey.id,
          invitationId,
        });
      }
      return code;
    }));
    // Kode undangan ditukar resolver publik menjadi URL bertoken panjang; audit hanya memuat ID. Token
    // mentah juga keluar di respons ini; di basis data hanya hash untuk pencocokan dan ciphertext untuk pengelola/email/resolver.
    await audit(req, 'Buat undangan', `${survey.id} · ${invitationId}`, 'berhasil');
    res.status(201).json({
      data: {
        invitation: {
          id: invitationId,
          code,
          assignment_id: assignmentId,
          version_id: published.id,
          status: 'active',
          expires_at: expiresAt,
          recipient_email: recipientEmail,
          email_status: recipientEmail ? 'queued' : null,
        },
        token,
        url: `/s/${token}`,
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

surveysRouter.post('/invitations/:id/revoke', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    const invitation = await get<{ id: string; survey_id: string }>(
      'SELECT id, survey_id FROM invitations WHERE id = ?',
      req.params.id,
    );
    if (!invitation) fail(404, 'invitation_not_found', 'Undangan tidak ditemukan.');
    await requireManageSurvey(req.account, invitation.survey_id);
    // Undangan terpakai tetap 'used' (sama dengan undangan organisasi). Guard di WHERE menutup
    // balapan dengan kiriman yang mengunci baris undangan dan menandainya used di transaksinya.
    const revoked = await run(
      `UPDATE invitations SET status = 'revoked', revoked_at = ?, token_ciphertext = NULL
        WHERE id = ? AND status <> 'used' AND used_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM responses r WHERE r.assignment_id = invitations.assignment_id)`,
      nowIso(),
      invitation.id,
    );
    if (revoked === 0) fail(409, 'invitation_used', 'Undangan sudah dipakai dan tidak dapat dicabut.');
    await audit(req, 'Cabut undangan', `${invitation.survey_id} · ${invitation.id}`, 'berhasil');
    res.json({ data: { ok: true } });
  } catch (error) {
    sendError(res, error);
  }
});

surveysRouter.post('/invitations/:id/reissue', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    const invitation = await get<{ id: string; survey_id: string; assignment_id: string; expires_at: string | null; recipient_email: string | null }>(
      'SELECT id, survey_id, assignment_id, expires_at, recipient_email FROM invitations WHERE id = ?',
      req.params.id,
    );
    if (!invitation) fail(404, 'invitation_not_found', 'Undangan tidak ditemukan.');
    await requireManageSurvey(req.account, invitation.survey_id);
    const assignment = await get<{ id: string; survey_id: string; version_id: string }>(
      'SELECT id, survey_id, version_id FROM assignments WHERE id = ?',
      invitation.assignment_id,
    );
    if (!assignment) fail(404, 'assignment_not_found', 'Penugasan undangan tidak ditemukan.');
    const keepsDeadline = req.body?.expires_at === undefined;
    if (keepsDeadline && invitation.expires_at !== null && !(Date.parse(invitation.expires_at) > Date.now())) {
      fail(422, 'validation_error', 'Batas waktu undangan ini sudah lewat. Pilih tanggal baru.', { field: 'expires_at' });
    }
    const expiresAt = keepsDeadline ? invitation.expires_at : invitationExpiresAt(req.body.expires_at);
    const nextId = newId('inv');
    const token = randomBytes(18).toString('base64url');
    const { outcome, code } = await withNewInvitationCode('UND', (code) => withTx(async () => {
      await holdUnarchivedSurvey(assignment.survey_id);
      const locked = await get<{ id: string }>('SELECT id FROM assignments WHERE id = ? FOR UPDATE', assignment.id);
      if (!locked) return { outcome: 'missing', code };
      const existingResponse = await get<{ id: string }>('SELECT id FROM responses WHERE assignment_id = ? LIMIT 1', assignment.id);
      if (existingResponse) return { outcome: 'submitted', code };
      await run(
        "UPDATE invitations SET status = 'revoked', revoked_at = ?, token_ciphertext = NULL WHERE assignment_id = ? AND status = 'active'",
        nowIso(),
        assignment.id,
      );
      await run(
        `INSERT INTO invitations (id, assignment_id, survey_id, version_id, code, token_hash, token_ciphertext, status, expires_at, used_at, revoked_at, created_at, recipient_email)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, NULL, NULL, ?, ?)`,
        nextId,
        assignment.id,
        assignment.survey_id,
        assignment.version_id,
        code,
        sha256Hex(token),
        encryptLinkToken(token),
        expiresAt,
        nowIso(),
        invitation.recipient_email,
      );
      return { outcome: 'created', code };
    }));
    if (outcome === 'missing') fail(404, 'assignment_not_found', 'Penugasan undangan tidak ditemukan.');
    if (outcome === 'submitted') fail(409, 'already_submitted', 'Penugasan ini sudah memiliki respons final.');
    await audit(req, 'Terbitkan ulang undangan', `${invitation.survey_id} · ${nextId}`, 'berhasil');
    res.status(201).json({
      data: {
        invitation: { id: nextId, code, assignment_id: assignment.id, version_id: assignment.version_id, status: 'active', expires_at: expiresAt, recipient_email: invitation.recipient_email },
        token,
        url: `/s/${token}`,
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

surveysRouter.get('/surveys/:id/settings', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    const survey = await requireSurvey(req.params.id);
    if (!(await canReadSurveyMetadata(req.account, survey))) {
      fail(403, 'forbidden_survey', 'Anda tidak memiliki akses ke survei ini.');
    }
    const settings = await get<{ allow_results: number; allow_individual: number; response_notifications: number }>(
      'SELECT allow_results, allow_individual, response_notifications FROM survey_settings WHERE survey_id = ?',
      survey.id,
    );
    res.json({
      data: {
        allowResults: Boolean(settings?.allow_results),
        allowIndividual: Boolean(settings?.allow_individual),
        consentRequired: survey.consent_required,
        responseNotifications: Boolean(settings?.response_notifications ?? 1),
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

surveysRouter.put('/surveys/:id/settings', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    const survey = await requireManageSurvey(req.account, req.params.id);
    const storedSettings = await settingsFor(survey.id);
    const allowResults = req.body?.allowResults === undefined
      ? Boolean(storedSettings?.allow_results ?? 1)
      : asBoolean(req.body.allowResults, true);
    const allowIndividual = req.body?.allowIndividual === undefined
      ? Boolean(storedSettings?.allow_individual ?? 0)
      : asBoolean(req.body.allowIndividual, false);
    const responseNotifications = req.body?.responseNotifications === undefined
      ? Boolean(storedSettings?.response_notifications ?? 1)
      : asBoolean(req.body.responseNotifications, true);
    // Field yang tidak dikirim mempertahankan nilai tersimpan, sama seperti pengaturan izin hasil.
    const consentRequired =
      req.body?.consent_required === undefined
        ? survey.consent_required
        : consentRequiredInput(req.body.consent_required, survey.organization_id);
    await withTx(async () => {
      await run(
        `INSERT INTO survey_settings (survey_id, allow_results, allow_individual, response_notifications) VALUES (?, ?, ?, ?)
         ON CONFLICT(survey_id) DO UPDATE SET allow_results = excluded.allow_results, allow_individual = excluded.allow_individual,
           response_notifications = excluded.response_notifications`,
        survey.id,
        allowResults ? 1 : 0,
        allowIndividual ? 1 : 0,
        responseNotifications ? 1 : 0,
      );
      await run('UPDATE surveys SET consent_required = ?, updated_at = ? WHERE id = ?', consentRequired, nowIso(), survey.id);
    });
    await audit(req, 'Ubah pengaturan hasil', survey.id, 'berhasil', { allowResults, allowIndividual, consentRequired, responseNotifications });
    res.json({ data: { allowResults, allowIndividual, consentRequired, responseNotifications } });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * SEC-10: cetak ulang tautan umum satu survei. Token hanya ada sebagai hash, jadi satu-satunya cara
 * menampilkannya lagi adalah menerbitkan token baru untuk baris `public_links` yang dipilih; bentuk
 * token lama berhenti berlaku. Tautan diarahkan ke versi terbit terbaru (`latest`), bukan versi acuan
 * pembuatan, karena tautan umum memang di-remap ke versi terbit terbaru (BF-04).
 */
surveysRouter.post('/surveys/:id/public-link/token', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    if (!rateLimit({ key: `link-token:${req.account.id}`, limit: 30, windowMs: 60 * 60 * 1000 })) {
      fail(429, 'rate_limited', 'Terlalu banyak token tautan umum dicetak ulang dalam satu jam. Coba lagi nanti.');
    }
    const survey = await requireManageSurvey(req.account, req.params.id);
    const latest = await get<{ id: string }>(
      `SELECT id FROM survey_versions WHERE survey_id = ? AND status = 'published' ORDER BY number DESC LIMIT 1`,
      survey.id,
    );
    if (!latest) fail(409, 'no_published_version', 'Terbitkan versi sebelum mencetak tautan umum.');
    const latestVersionId = latest.id;
    const token = `pl_${randomBytes(12).toString('base64url')}`;
    const linkId = await withTx(async () => {
      // Serialkan semua cetak ulang untuk survei ini. Tanpa kunci baris survei, dua transaksi dapat
      // membaca baris target yang sama lalu menimpa token dalam urutan yang tidak sama dengan respons.
      await get('SELECT id FROM surveys WHERE id = ? FOR NO KEY UPDATE', survey.id);
      const rotatedId = await rotateLatestPublicLink();
      // Cetak ulang mematikan semua tautan umum lain survei ini, termasuk tautan versi lama yang
      // masih dilayani ulang ke versi terbaru: cetak ulang dipakai bila tautan bocor.
      await run(
        `UPDATE public_links SET status = 'closed', closed_reason = 'rotated', token_ciphertext = NULL
          WHERE survey_id = ? AND id <> ?
            AND (status = 'active' OR (status = 'closed' AND closed_reason IN (${CONTINUABLE_CLOSE_REASONS.map(() => '?').join(', ')})))`,
        survey.id,
        rotatedId,
        ...CONTINUABLE_CLOSE_REASONS,
      );
      return rotatedId;
    });
    async function rotateLatestPublicLink(): Promise<string> {
      // Setiap versi terbit memiliki baris tautannya. Cetak ulang memakai baris versi terbit terbaru
      // bila ada sehingga baris lama tetap menjadi bukti tautan superseded dan tidak menabrak unique
      // index (survey_id, version_id). Fallback baris tertua hanya dipakai bila versi terbaru belum
      // punya baris; dalam keadaan itu tidak ada baris lain yang dapat bentrok untuk version_id ini.
      const latestLink = await get<{ id: string }>(
        'SELECT id FROM public_links WHERE survey_id = ? AND version_id = ? ORDER BY created_at ASC, id ASC LIMIT 1',
        survey.id,
        latestVersionId,
      );
      const created = latestLink ?? await get<{ id: string }>(
        `SELECT id FROM public_links
          WHERE survey_id = ? AND status = 'closed' AND closed_reason IN (${CONTINUABLE_CLOSE_REASONS.map(() => '?').join(', ')})
          ORDER BY created_at DESC, id DESC LIMIT 1`,
        survey.id,
        ...CONTINUABLE_CLOSE_REASONS,
      );
      const now = nowIso();
      if (created) {
        if (latestLink) {
          await run(
            `UPDATE public_links
                SET token_hash = ?, token_ciphertext = ?, label = ?, status = 'active', closed_reason = NULL,
                    expires_at = NULL, created_at = ?
              WHERE id = ?`,
            sha256Hex(token),
            encryptLinkToken(token),
            `Tautan umum · ${survey.title}`,
            now,
            created.id,
          );
        } else {
          await run(
            `UPDATE public_links
                SET version_id = ?, token_hash = ?, token_ciphertext = ?, label = ?, status = 'active', closed_reason = NULL,
                    expires_at = NULL, created_at = ?
              WHERE id = ?`,
            latestVersionId,
            sha256Hex(token),
            encryptLinkToken(token),
            `Tautan umum · ${survey.title}`,
            now,
            created.id,
          );
        }
        return created.id;
      }
      const linkId = newId('pl');
      await run(
        `INSERT INTO public_links (id, survey_id, version_id, token_hash, token_ciphertext, label, status, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', NULL, ?)`,
        linkId,
        survey.id,
        latestVersionId,
        sha256Hex(token),
        encryptLinkToken(token),
        `Tautan umum · ${survey.title}`,
        now,
      );
      return linkId;
    }
    await audit(req, 'Terbitkan token tautan umum', `${survey.id} · ${linkId}`, 'berhasil');
    res.status(201).json({ data: { id: linkId, token, url: `/s/${token}` } });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * Versi ringkasan, jawaban, dan ekspor bila `?version` tidak dikirim: versi terbit, atau setelah survei ditutup atau
 * diarsipkan, versi terakhir yang pernah terbit. Draf yang ikut ditutup arsip tidak punya published_at.
 */
async function defaultResultVersion(surveyId: string): Promise<VersionRow> {
  const version = await get<VersionRow>(
    `SELECT * FROM survey_versions
      WHERE survey_id = ? AND (status = 'published' OR (status = 'closed' AND published_at IS NOT NULL))
      ORDER BY status = 'published' DESC, number DESC LIMIT 1`,
    surveyId,
  );
  if (!version) fail(409, 'no_published_version', 'Belum ada versi terbit untuk survei ini.');
  return version;
}

/**
 * Versi hasil selalu diresolusi dalam lingkup survei. ID yang tidak ada dan ID milik survei lain
 * menghasilkan jawaban yang sama sehingga endpoint tidak menjadi oracle keberadaan version_id.
 */
async function resultVersion(surveyId: string, requested: string): Promise<VersionRow> {
  if (!requested) return defaultResultVersion(surveyId);
  const version = await get<VersionRow>(`SELECT ${VERSION_COLUMNS} FROM survey_versions WHERE id = ? AND survey_id = ?`, requested, surveyId);
  if (!version) fail(404, 'version_not_found', 'Versi hasil tidak ditemukan untuk survei ini.');
  return version;
}

async function everPublishedVersions(surveyId: string): Promise<VersionRow[]> {
  return all<VersionRow>(
    `SELECT ${VERSION_COLUMNS} FROM survey_versions WHERE survey_id = ? AND published_at IS NOT NULL ORDER BY number`,
    surveyId,
  );
}

surveysRouter.get('/surveys/:id/summary', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    if (!rateLimit({ key: `summary-read:${req.account.id}`, limit: 600, windowMs: 60 * 60 * 1000 })) {
      fail(429, 'rate_limited', 'Terlalu banyak pembacaan ringkasan dalam satu jam. Coba lagi nanti.');
    }
    const survey = await requireSurvey(req.params.id);
    if (!(await canReadAggregate(req.account, survey))) {
      fail(403, 'forbidden_summary', 'Ringkasan tidak tersedia untuk akun ini.');
    }
    const requested = typeof req.query.version === 'string' ? req.query.version : '';
    if (!requested || requested === 'all') {
      if ((await everPublishedVersions(survey.id)).length === 0) {
        fail(409, 'no_published_version', 'Belum ada versi terbit untuk survei ini.');
      }
      res.json({ data: await summaryForAllVersions(survey.id) });
      return;
    }
    const version = await resultVersion(survey.id, requested);
    res.json({ data: await summaryFor(version.id) });
  } catch (error) {
    sendError(res, error);
  }
});

const RESPONSE_IDENTITY_SQL = 'p.email AS respondent_email, p.name AS respondent_name, p.gender AS respondent_gender, p.age AS respondent_age, p.custom_identity AS respondent_custom';

function responseWithIdentity(response: ResponseDbRow, version: VersionRow) {
  const { respondent_custom, ...row } = response;
  const schema = identitySchemaFor(version);
  const custom = Object.fromEntries(schema.custom.filter(({ key, mode }) => mode !== 'hidden' && respondent_custom?.[key] !== undefined)
    .map(({ key }) => [key, respondent_custom?.[key]]));
  return {
    ...row,
    ...(version.identity_schema ? {
      respondent_name: schema.builtins.name === 'hidden' ? null : row.respondent_name,
      respondent_email: schema.builtins.email === 'hidden' ? null : row.respondent_email,
      respondent_gender: schema.builtins.gender === 'hidden' ? null : row.respondent_gender,
      respondent_age: schema.builtins.age === 'hidden' ? null : row.respondent_age,
    } : {}),
    ...(Object.keys(custom).length ? { respondent_custom: custom } : {}),
  };
}

/** Satu batch respons ekspor; keyset `(submitted_at, id)` mengikuti urutan `ORDER BY submitted_at, id`. */
async function responseBatch(
  surveyId: string,
  versionIds: string[],
  after: ResponseDbRow | undefined,
  batchSize = EXPORT_BATCH_SIZE,
): Promise<ResponseDbRow[]> {
  const marks = versionIds.map(() => '?').join(',');
  if (!after) {
    return all<ResponseDbRow>(
      `SELECT r.*, ${RESPONSE_IDENTITY_SQL}
         FROM responses r LEFT JOIN respondents p ON p.id = r.respondent_id
        WHERE r.survey_id = ? AND r.version_id IN (${marks}) ORDER BY r.submitted_at, r.id LIMIT ?`,
      surveyId,
      ...versionIds,
      batchSize,
    );
  }
  return all<ResponseDbRow>(
    `SELECT r.*, ${RESPONSE_IDENTITY_SQL}
       FROM responses r LEFT JOIN respondents p ON p.id = r.respondent_id
      WHERE r.survey_id = ? AND r.version_id IN (${marks}) AND (r.submitted_at, r.id) > (?, ?)
      ORDER BY r.submitted_at, r.id LIMIT ?`,
    surveyId,
    ...versionIds,
    after.submitted_at,
    after.id,
    batchSize,
  );
}

const EXPORT_CONTEXT_MAX = 200;

/**
 * KP-03/BF-07: ekspor berisi data individual wajib menyebut penerima dan tujuan. Nilai dibaca dari query
 * atau header `X-Export-Recipient`/`X-Export-Purpose` (yang dipakai `downloadExport`); header menang.
 * Kosong/spasi → 422 `export_context_required`; lebih dari 200 karakter → 422 `validation_error`.
 */
function exportContext(req: AuthedRequest, field: 'recipient' | 'purpose', label = 'CSV'): string {
  const header = req.get(`X-Export-${field === 'recipient' ? 'Recipient' : 'Purpose'}`) ?? req.query[field];
  const value = typeof header === 'string' ? header.trim() : '';
  if (!value) {
    fail(
      422,
      'export_context_required',
      `Ekspor ${label} individual wajib menyebut recipient (penerima data) dan purpose (tujuan pemakaian).`,
    );
  }
  if (value.length > EXPORT_CONTEXT_MAX) {
    fail(422, 'validation_error', `${field} maksimal ${EXPORT_CONTEXT_MAX} karakter.`, { field });
  }
  return value;
}

/** Tulis potongan ekspor dan tunggu `drain` bila buffer penuh; false bila koneksi klien sudah tertutup.
 *  `exportState` dipakai shutdown: penantian drain habis lebih awal supaya baris audit 'gagal' sempat ditulis. */
async function writeExportChunk(res: Response, chunk: string | Uint8Array, exportState: RunningExport): Promise<boolean> {
  if (!res.write(chunk) && !res.destroyed && !exportState.aborted) {
    const { promise, resolve } = Promise.withResolvers<void>();
    const done = () => {
      res.off('drain', done);
      res.off('close', done);
      exportState.onAbort.delete(done);
      resolve();
    };
    res.on('drain', done);
    res.on('close', done);
    exportState.onAbort.add(done);
    await promise;
  }
  return !res.destroyed && !exportState.aborted;
}

function byResponse(rows: AnswerDbRow[]): Map<string, AnswerDbRow[]> {
  const map = new Map<string, AnswerDbRow[]>();
  for (const row of rows) {
    const list = map.get(row.response_id) ?? [];
    list.push(row);
    map.set(row.response_id, list);
  }
  return map;
}

/** Jawaban hanya untuk respons yang sudah dipaginasi, bukan seluruh jawaban versi. */
async function answersForResponses(responseIds: string[]): Promise<Map<string, AnswerDbRow[]>> {
  if (responseIds.length === 0) return new Map();
  const rows = await all<AnswerDbRow>(
    `SELECT a.response_id, a.question_code, a.option_id, a.value, a.text, a.skipped
       FROM answers a
      WHERE a.response_id IN (${responseIds.map(() => '?').join(',')})`,
    ...responseIds,
  );
  return byResponse(rows);
}

interface ExportColumn {
  code: string;
  label: string;
  type: QuestionDbRow['type'];
  required: number;
  section: string;
  group_code: string | null;
  dimension_code: string | null;
  direction: string | null;
  questionsByVersion: Map<string, QuestionDbRow>;
  optionsByQuestion: Map<string, OptionDbRow[]>;
}

/** Kolom gabungan mengikuti tata letak versi terbaru, lalu kode yang hanya ada di versi lebih lama. */
async function exportColumnsForVersions(versions: VersionRow[], includeText: boolean): Promise<ExportColumn[]> {
  const columns = new Map<string, ExportColumn>();
  for (const version of [...versions].reverse()) {
    for (const question of questionsGroupedBySection(await questionRows(version.id))) {
      if (!includeText && question.type === 'short_text') continue;
      let column = columns.get(question.code);
      if (!column) {
        column = {
          code: question.code,
          label: question.label,
          type: question.type,
          required: question.required,
          section: question.section,
          group_code: question.group_code,
          dimension_code: question.dimension_code,
          direction: question.direction,
          questionsByVersion: new Map(),
          optionsByQuestion: new Map(),
        };
        columns.set(question.code, column);
      }
      column.questionsByVersion.set(version.id, question);
      column.optionsByQuestion.set(question.id, await optionRows(question.id));
    }
  }
  return [...columns.values()];
}

/** Nilai dan label opsi seperti yang tertulis di CSV dan kodebook. */
function exportOptionMeaning(option: OptionDbRow, index: number): { value: number; label: string } {
  const value = option.value ?? index + 1;
  return { value, label: option.label.trim() || String(value) };
}

/**
 * Kelompokkan versi yang arti angkanya sama; kelompok versi terbaru ditulis terakhir. Urutan opsi tidak
 * mengubah arti. Tiap kelompok memakai pertanyaan versi terbarunya karena `questionsByVersion` terbaru dulu.
 */
function codebookOptionGroups(column: ExportColumn): Array<{ question: QuestionDbRow; options: OptionDbRow[]; versionIds: string[] }> {
  const groups = new Map<string, { question: QuestionDbRow; options: OptionDbRow[]; versionIds: string[] }>();
  for (const [versionId, question] of column.questionsByVersion) {
    const options = column.optionsByQuestion.get(question.id) ?? [];
    const signature = JSON.stringify(options.map((option, index) => {
      const { value, label } = exportOptionMeaning(option, index);
      return JSON.stringify([value, label]);
    }).sort());
    const group = groups.get(signature);
    if (group) group.versionIds.push(versionId);
    else groups.set(signature, { question, options, versionIds: [versionId] });
  }
  return [...groups.values()].reverse();
}

function exportColumnChanged(column: ExportColumn): boolean {
  const signatures = new Set(
    [...column.questionsByVersion.values()].map((question) => {
      const options = column.optionsByQuestion.get(question.id) ?? [];
      return JSON.stringify([
        question.label,
        question.type,
        options.map((option, index) => {
          const { value, label } = exportOptionMeaning(option, index);
          return [label, value];
        }),
      ]);
    }),
  );
  return signatures.size > 1;
}

const IDENTITY_COLUMNS = [
  { key: 'respondent_email', builtin: 'email', label: 'Email', type: 'email' },
  { key: 'respondent_name', builtin: 'name', label: 'Nama', type: 'text' },
  { key: 'respondent_gender', builtin: 'gender', label: 'Jenis kelamin', type: 'single_choice' },
  { key: 'respondent_age', builtin: 'age', label: 'Usia', type: 'integer' },
] as const;
interface IdentityColumnDefinition {
  label: string;
  type: string;
  required: boolean;
  values: string[][];
}
interface IdentityColumn {
  key: (typeof IDENTITY_COLUMNS)[number]['key'] | `respondent_custom.${CustomIdentityKey}`;
  customKey?: CustomIdentityKey;
  definitions: Map<string, IdentityColumnDefinition>;
}

function exportIdentityColumns(versions: VersionRow[]): IdentityColumn[] {
  const columns = new Map<IdentityColumn['key'], IdentityColumn>();
  for (const { key } of IDENTITY_COLUMNS) columns.set(key, { key, definitions: new Map() });
  for (const version of versions) {
    const { builtins, custom } = identitySchemaFor(version);
    for (const { key, builtin, label, type } of IDENTITY_COLUMNS) {
      const mode = builtins[builtin];
      if (mode === 'hidden') continue;
      columns.get(key)!.definitions.set(version.id, {
        label, type, required: mode === 'required',
        values: builtin === 'gender' ? Object.entries(RESPONDENT_GENDER_LABELS) : [['', '']],
      });
    }
    for (const field of custom) {
      if (field.mode === 'hidden') continue;
      const key = `respondent_custom.${field.key}` as const;
      const column = columns.get(key) ?? { key, customKey: field.key, definitions: new Map<string, IdentityColumnDefinition>() };
      column.definitions.set(version.id, {
        label: field.label, type: field.type, required: field.mode === 'required',
        values: field.type === 'single_choice' ? field.options.map((value) => [value, value]) : [['', '']],
      });
      columns.set(key, column);
    }
  }
  return [...columns.values()].filter(({ definitions }) => definitions.size > 0);
}

function identityCodebookRows(versions: VersionRow[], combined: boolean): unknown[][] {
  return exportIdentityColumns(versions).flatMap(({ key, definitions }) => {
    const groups = new Map<string, { definition: IdentityColumnDefinition; numbers: number[] }>();
    for (const version of versions) {
      const definition = definitions.get(version.id);
      if (!definition) continue;
      const signature = JSON.stringify(definition);
      const group = groups.get(signature) ?? { definition, numbers: [] };
      group.numbers.push(version.number);
      groups.set(signature, group);
    }
    return [...groups.values()].flatMap(({ definition: { label, type, required, values }, numbers }) => {
      const emptyMeaning = required
        ? definitions.size < versions.length ? 'Tidak tercatat atau tidak diminta pada versi ini' : 'Tidak tercatat pada respons lama'
        : 'Tidak diisi atau tidak diminta pada versi ini';
      return values.map(([value, valueLabel]) => {
        const row = [key, label, type, required ? 1 : 0, 'Identitas responden', '', '', '', value, valueLabel, emptyMeaning];
        return combined ? [...row, numbers.join('|'), groups.size > 1] : [numbers[0], ...row];
      });
    });
  });
}

function responseMetadataHeader(allVersions: boolean, identityColumns: IdentityColumn[]): string[] {
  return [
    'response_id',
    'respondent_id',
    ...identityColumns.map(({ key }) => key),
    'survey_id',
    allVersions ? 'versi' : 'survey_version',
    'assignment_id',
    'collection_mode',
    'identity_source',
    'submitted_at',
    'organisasi',
    'cara_masuk',
  ];
}

function responseExportHeader(allVersions: boolean, exportColumns: ExportColumn[], identityColumns: IdentityColumn[]): string[] {
  return [...responseMetadataHeader(allVersions, identityColumns), ...exportColumns.map(({ code }) => code)];
}

function generalAnswerCell(type: 'likert' | 'single_choice', options: OptionDbRow[], answer: AnswerDbRow): WorkbookCell {
  if (type === 'likert' && Number.isFinite(answer.value)) return answer.value;
  const position = options.findIndex((option) => option.id === answer.option_id);
  const referenced = options[position];
  if (type === 'likert' && referenced) {
    const value = referenced.value ?? position + 1; // Same legacy NULL-option position as the CSV codebook.
    if (Number.isFinite(value)) return value;
  }
  if (type === 'single_choice') {
    // Old value-only answers can be resolved by a unique stored value, not by a guessed position.
    const valueMatches = answer.option_id === null && Number.isFinite(answer.value)
      ? options.filter((option) => option.value === answer.value) : [];
    const option = referenced ?? (valueMatches.length === 1 ? valueMatches[0] : undefined);
    if (option?.label.trim() && !xlsxTextProblem(option.label)) return option.label;
  }
  if (answer.option_id === null && answer.value === null && !answer.text) return null;
  const reference = answer.option_id && !xlsxTextProblem(answer.option_id) ? `; referensi: ${answer.option_id}` : '';
  const value = answer.value === null ? '' : `; nilai tersimpan: ${answer.value}`;
  return `[Opsi tidak terbaca${value}${reference}]`;
}

function responseIdentityValue(response: ResponseDbRow, { key, customKey, definitions }: IdentityColumn): WorkbookCell {
  if (!definitions.has(response.version_id)) return '';
  if (customKey) return response.respondent_custom?.[customKey] ?? '';
  return response[key as (typeof IDENTITY_COLUMNS)[number]['key']] ?? '';
}

function responseMetadataValues(
  response: ResponseDbRow,
  versionNumbers: Map<string, number>,
  fallbackVersionNumber: number,
  organisasi: string,
  identityColumns: IdentityColumn[],
): WorkbookCell[] {
  return [
    response.id,
    response.respondent_id,
    ...identityColumns.map((column) => responseIdentityValue(response, column)),
    response.survey_id,
    versionNumbers.get(response.version_id) ?? fallbackVersionNumber,
    response.assignment_id ?? '',
    response.collection_mode,
    response.identity_source,
    response.submitted_at,
    organisasi,
    response.assignment_id === null ? 'tautan_umum' : 'undangan',
  ];
}

function exportResponseValues(
  response: ResponseDbRow,
  answers: AnswerDbRow[],
  versionNumbers: Map<string, number>,
  fallbackVersionNumber: number,
  organisasi: string,
  exportColumns: ExportColumn[],
  includeText: boolean,
  identityColumns: IdentityColumn[],
): WorkbookCell[] {
  const byCode = new Map(answers.map((answer) => [answer.question_code, answer]));
  return [
    ...responseMetadataValues(response, versionNumbers, fallbackVersionNumber, organisasi, identityColumns),
    ...exportColumns.map((column) => {
      const versionQuestion = column.questionsByVersion.get(response.version_id);
      if (!versionQuestion) return '';
      const answer = byCode.get(column.code);
      if (!answer || answer.skipped === 1) return '';
      if (versionQuestion.type === 'short_text') return includeText ? answer.text ?? '' : '';
      if (answer.value !== null && answer.value !== undefined) return answer.value;
      const options = column.optionsByQuestion.get(versionQuestion.id) ?? [];
      const position = options.findIndex((option) => option.id === answer.option_id);
      return position >= 0 ? position + 1 : '';
    }),
  ];
}

async function buildCsvArtifactContent(input: {
  surveyId: string;
  exportVersions: VersionRow[];
  versionNumbers: Map<string, number>;
  fallbackVersionNumber: number;
  organisasi: string;
  exportColumns: ExportColumn[];
  includeText: boolean;
  allVersions: boolean;
}): Promise<Buffer> {
  const maxBytes = exportArtifactMaxBytes();
  const identityColumns = exportIdentityColumns(input.exportVersions);
  const parts = [`${CSV_BOM}${csvLine(responseExportHeader(input.allVersions, input.exportColumns, identityColumns))}${CSV_EOL}`];
  let bytes = Buffer.byteLength(parts[0], 'utf8');
  for (let after: ResponseDbRow | undefined; ; ) {
    const batch = await responseBatch(input.surveyId, input.exportVersions.map((row) => row.id), after);
    const answersByResponse = await answersForResponses(batch.map((response) => response.id));
    for (const response of batch) {
      const line = `${csvLine(exportResponseValues(
        response,
        answersByResponse.get(response.id) ?? [],
        input.versionNumbers,
        input.fallbackVersionNumber,
        input.organisasi,
        input.exportColumns,
        input.includeText,
        identityColumns,
      ))}${CSV_EOL}`;
      bytes += Buffer.byteLength(line, 'utf8');
      if (bytes > maxBytes) assertArtifactSize(bytes);
      parts.push(line);
    }
    if (batch.length < EXPORT_BATCH_SIZE) break;
    after = batch[batch.length - 1];
  }
  return Buffer.from(parts.join(''), 'utf8');
}

/**
 * CSV lengkap untuk artefak ekspor-before-delete akun individu. Pemilik survei selalu berhak
 * membaca teks bebas dan seluruh versi terbit, jadi tidak ada grant/settings yang perlu dinilai.
 * Mengembalikan null bila survei belum pernah terbit (tidak ada respons untuk diekspor).
 */
export async function buildIndividualSurveyCsvContent(survey: SurveyRow): Promise<{ filename: string; content: Buffer } | null> {
  const exportVersions = await everPublishedVersions(survey.id);
  if (exportVersions.length === 0) return null;
  const fallback = exportVersions[exportVersions.length - 1]!;
  const versionNumbers = new Map(exportVersions.map((row) => [row.id, row.number]));
  const exportColumns = await exportColumnsForVersions(exportVersions, true);
  const content = await buildCsvArtifactContent({
    surveyId: survey.id,
    exportVersions,
    versionNumbers,
    fallbackVersionNumber: fallback.number,
    organisasi: survey.organization_id ?? 'publik',
    exportColumns,
    includeText: true,
    allVersions: true,
  });
  return { filename: `hasil-${survey.id}-semua-versi.csv`, content };
}

interface WorkbookPlan {
  headers: string[];
  rowValues(response: ResponseDbRow, answers: AnswerDbRow[]): WorkbookCell[];
  inspect(response: ResponseDbRow, answers: AnswerDbRow[]): void;
  validate(): void;
  general?: {
    auditColumns: string[];
    guideMappings: WorkbookCell[][];
    metadataHeaders: string[];
    metadataValues(response: ResponseDbRow): WorkbookCell[];
  };
}

const GENERAL_QUESTION_TAGS = { likert: 'Likert', short_text: 'Essay', single_choice: 'Pilihan' } as const;

async function planGeneralWorkbook(
  survey: SurveyRow, versions: VersionRow[], combined: boolean, includeText: boolean,
): Promise<WorkbookPlan> {
  const exportColumns = await exportColumnsForVersions(versions, includeText);
  const identityColumns = exportIdentityColumns(versions);
  const nameColumn = identityColumns.find(({ key }) => key === 'respondent_name');
  const additionalIdentity = identityColumns.filter(({ key }) => key !== 'respondent_name');
  const metadataHeaders = ['baris_Data_Survei', ...responseMetadataHeader(combined, additionalIdentity)];
  const versionNumbers = new Map(versions.map(({ id, number }) => [id, number]));
  const fallbackVersionNumber = versions.at(-1)!.number;
  const guideMappings: WorkbookCell[][] = [];
  const questionHeaders = exportColumns.map((column) => {
    // Definitions follow the same newest-first order as the combined export columns.
    const definitions = [...column.questionsByVersion.entries()];
    const variedType = definitions.some(([, question]) => question.type !== column.type);
    const varies = variedType || definitions.some(([, question]) => question.label !== column.label);
    const latestVersionId = definitions[0]![0];
    if (varies) {
      for (const [versionId, question] of definitions.reverse()) {
        guideMappings.push([column.code, `v${versionNumbers.get(versionId)} | ${GENERAL_QUESTION_TAGS[question.type]}`, question.label]);
      }
    }
    const versionTag = varies ? ` (v${versionNumbers.get(latestVersionId)}; lihat panduan)` : '';
    const typeTag = variedType ? 'Antarversi' : GENERAL_QUESTION_TAGS[column.type];
    return `[Q][${typeTag}] ${column.code} - ${column.label}${versionTag}`;
  });
  const headers = ['name', ...questionHeaders, 'kalkulasi', 'kategori'];
  const metadataValues = (response: ResponseDbRow) => responseMetadataValues(
    response, versionNumbers, fallbackVersionNumber, survey.organization_id ?? 'publik', additionalIdentity,
  );
  const rowValues = (response: ResponseDbRow, answers: AnswerDbRow[]): WorkbookCell[] => {
    const byCode = new Map(answers.map((answer) => [answer.question_code, answer]));
    return [
      nameColumn ? responseIdentityValue(response, nameColumn) : null,
      ...exportColumns.map((column) => {
        const question = column.questionsByVersion.get(response.version_id);
        const answer = byCode.get(column.code);
        if (!question || !answer || answer.skipped === 1) return null;
        if (question.type === 'short_text') return answer.text;
        return generalAnswerCell(question.type, column.optionsByQuestion.get(question.id) ?? [], answer);
      }),
      null, null,
    ];
  };
  const hasInvalidText = (cells: WorkbookCell[]) => cells.some((cell) => typeof cell === 'string' && xlsxTextProblem(cell));
  let invalidRows = 0;
  return {
    headers,
    rowValues,
    general: {
      auditColumns: responseExportHeader(combined, exportColumns, identityColumns),
      guideMappings,
      metadataHeaders,
      metadataValues,
    },
    inspect(response, answers) {
      if (hasInvalidText(rowValues(response, answers)) || hasInvalidText(metadataValues(response))) invalidRows += 1;
    },
    validate() {
      if (invalidRows > 0 || hasInvalidText(headers) || hasInvalidText(metadataHeaders) || guideMappings.some(hasInvalidText)) {
        fail(409, 'xlsx_incompatible_responses', 'Ada teks yang tidak dapat ditulis di Excel. Unduh CSV agar data tetap utuh.', { rows: invalidRows });
      }
    },
  };
}

async function planTechnostressWorkbook(
  req: AuthedRequest,
  versions: VersionRow[],
  combined: boolean,
  includeText: boolean,
  object: string,
  metadata: Record<string, unknown>,
): Promise<WorkbookPlan> {
  if (versions.some((version) => identitySchemaFor(version).builtins.name === 'hidden')) {
    await audit(req, 'Ekspor XLSX', object, 'gagal', { ...metadata, reason: 'xlsx_incompatible_identity' });
    fail(409, 'xlsx_incompatible_identity', 'Excel Technostress memerlukan kolom Nama. Pilih versi yang meminta nama atau unduh Excel umum atau CSV.');
  }
  const instrument = [];
  for (const version of versions) {
    const questions = await questionRows(version.id);
    if (!includeText && questions.some((question) => question.type === 'short_text')) {
      await audit(req, 'Ekspor XLSX', object, 'ditolak', { ...metadata, reason: 'forbidden_export_free_text' });
      fail(403, 'forbidden_export_free_text', 'Excel Technostress memerlukan izin membaca jawaban esai. Minta izin tersebut atau unduh Excel umum atau CSV tanpa jawaban esai.');
    }
    const images = versions.length > 1 ? await imagesForVersion(version.id) : [];
    const items = [];
    for (const question of questions) {
      const options = question.type === 'likert' ? await optionRows(question.id) : [];
      const signature = respondentQuestionSignature(
        question,
        [...options].sort((a, b) => (a.value ?? 0) - (b.value ?? 0)),
        images,
      );
      items.push({ ...question, options, signature });
    }
    instrument.push({ number: version.number, questions: items });
  }
  const plan = planTechnostressExport(instrument);
  if (plan.issues.length) {
    const reasons = new Set(plan.issues.map((issue) => issue.type));
    const problem = reasons.has('unsupported_likert_scale')
      ? 'Ada pertanyaan Likert yang tidak memakai skala 1 sampai 5.'
      : reasons.has('ambiguous_header') || reasons.has('duplicate_question_code')
        ? 'Ada judul kolom atau kode pertanyaan yang sama sehingga jawaban tidak bisa dibedakan.'
        : reasons.has('invalid_header')
          ? 'Ada label pertanyaan yang tidak bisa ditulis di Excel.'
          : reasons.has('unsupported_question_type')
            ? 'Ada jenis pertanyaan yang tidak didukung Excel Technostress.'
            : 'Pertanyaan atau skala jawaban berbeda antarversi.';
    const next = combined && versions.length > 1
      ? 'Pilih satu versi yang kompatibel untuk Excel Technostress, atau unduh Excel umum atau CSV untuk semua versi.'
      : 'Unduh Excel umum atau CSV untuk mendapatkan respons tanpa mengubah skala atau judul kolom.';
    await audit(req, 'Ekspor XLSX', object, 'gagal', { ...metadata, reason: 'xlsx_incompatible_instrument' });
    fail(409, 'xlsx_incompatible_instrument', `${problem} ${next}`, { issues: plan.issues });
  }
  const validator = createTechnostressValidator(plan);
  return {
    headers: plan.headers,
    inspect: validator.inspect,
    rowValues: validator.rowValues,
    validate() {
      const issues = validator.issues();
      if (issues.length === 0) return;
      const problems = [];
      if (issues.some(({ type }) => type === 'unnamed_response')) problems.push('ada respons tanpa nama');
      if (issues.some(({ type }) => type === 'invalid_likert_value')) problems.push('ada nilai Likert di luar skala 1 sampai 5');
      if (issues.some(({ type }) => type === 'unsupported_character' || type === 'text_too_long')) problems.push('ada teks yang tidak bisa ditulis di Excel');
      fail(409, 'xlsx_incompatible_responses', `Data tidak cocok dengan format Excel Technostress: ${problems.join('; ')}. Unduh Excel umum atau CSV.`, { issues });
    },
  };
}

async function exportSurveyWorkbook(
  req: AuthedRequest,
  res: Response,
  survey: SurveyRow,
  versions: VersionRow[],
  combined: boolean,
  includeText: boolean,
  format: WorkbookFormat,
  context: { recipient: string; purpose: string },
): Promise<void> {
  const scope = combined ? 'semua versi' : `v${versions[0]!.number}`;
  const object = `${survey.id} · ${scope}`;
  const suffix = format === 'xlsx_general' ? '-umum' : '';
  const filename = `hasil-${survey.id}-${scope.replace(' ', '-')}${suffix}.xlsx`;
  const metadata = { format, individual: true, includeText, filename, ...context };
  const plan = format === 'xlsx'
    ? await planTechnostressWorkbook(req, versions, combined, includeText, object, metadata)
    : await planGeneralWorkbook(survey, versions, combined, includeText);

  // Do not read response data until the start audit is durable.
  await audit(req, 'Mulai ekspor XLSX', object, 'dimulai', {
    ...metadata, columns: plan.general?.auditColumns ?? plan.headers, request_accept: requestAccept(req),
  });
  const actor: AuditActor = { account: req.account };
  const state: RunningExport = {
    audit: () => audit(actor, 'Ekspor XLSX', object, 'gagal', { ...metadata, rows: state.rows, reason: 'shutdown' }),
    rows: 0,
    aborted: false,
    onAbort: new Set(),
  };
  const versionIds = versions.map(({ id }) => id);
  const ensureOpen = () => {
    if (state.aborted || res.destroyed) throw new ExportAborted();
  };
  async function* responseBatches() {
    for (let after: ResponseDbRow | undefined; ; ) {
      ensureOpen();
      const batch = await responseBatch(survey.id, versionIds, after, XLSX_BATCH_SIZE);
      ensureOpen();
      yield batch;
      if (batch.length < XLSX_BATCH_SIZE) return;
      after = batch.at(-1);
    }
  }
  async function* responseRows() {
    for await (const batch of responseBatches()) {
      const answers = await answersForResponses(batch.map(({ id }) => id));
      ensureOpen();
      for (const response of batch) {
        ensureOpen();
        yield { response, answers: answers.get(response.id) ?? [] };
      }
    }
  }
  async function* workbookRows() {
    for await (const { response, answers } of responseRows()) {
      yield plan.rowValues(response, answers);
      state.rows += 1;
    }
  }
  async function* workbookMetadataRows(general: NonNullable<WorkbookPlan['general']>) {
    let dataRow = 2;
    for await (const batch of responseBatches()) {
      for (const response of batch) {
        ensureOpen();
        yield [dataRow++, ...general.metadataValues(response)];
      }
    }
  }
  async function prepareWorkbook() {
    // Preflight and both streamed response sheets must share a snapshot and keyset order.
    await run('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    // Preflight in batches so legacy data errors remain JSON, not partially downloaded workbooks.
    if (plan.headers.length > 16_384 || (plan.general?.metadataHeaders.length ?? 0) > 16_384) {
      fail(409, 'xlsx_column_limit', 'Jumlah kolom melebihi batas Excel. Pilih satu versi atau unduh CSV.');
    }
    let rowCount = 0;
    for await (const { response, answers } of responseRows()) {
      if (++rowCount >= 1_048_576) {
        fail(409, 'xlsx_row_limit', 'Jumlah respons melebihi batas baris Excel. Pilih satu versi atau unduh CSV.');
      }
      plan.inspect(response, answers);
    }
    plan.validate();
    return writeSurveyWorkbook({
      headers: plan.headers,
      rowCount,
      rows: workbookRows(),
      general: plan.general && {
        guideMappings: plan.general.guideMappings,
        metadataHeaders: plan.general.metadataHeaders,
        metadataRows: workbookMetadataRows(plan.general),
      },
      write: async (chunk) => {
        ensureOpen();
        if (!res.headersSent) {
          res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
          res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
          res.setHeader('Cache-Control', 'no-store');
        }
        if (!(await writeExportChunk(res, chunk, state))) throw new ExportAborted();
      },
    });
  }
  runningExports.add(state);
  try {
    const finalize = await withTx(prepareWorkbook);
    ensureOpen();
    await audit(req, 'Ekspor XLSX', object, 'berhasil', { ...metadata, rows: state.rows });
    ensureOpen();
    await finalize();
    res.end();
  } catch (error) {
    if (res.headersSent || state.aborted) res.destroy();
    if (!state.aborted) {
      const reason = error instanceof ExportAborted ? 'client_closed' : error instanceof ApiError ? error.code : 'stream_error';
      await audit(req, 'Ekspor XLSX', object, 'gagal', { ...metadata, rows: state.rows, reason });
    }
    if (!(error instanceof ExportAborted)) throw error;
  } finally {
    runningExports.delete(state);
  }
}

surveysRouter.get('/surveys/:id/export', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    if (!rateLimit({ key: `survey-export:${req.account.id}`, limit: 60, windowMs: 60 * 60 * 1000 })) {
      fail(429, 'rate_limited', 'Terlalu banyak ekspor survei dalam satu jam. Coba lagi nanti.');
    }
    const survey = await requireSurvey(req.params.id);
    const requestedFormat = req.query.format;
    const format: ExportFormat = requestedFormat === 'codebook' || requestedFormat === 'xlsx' || requestedFormat === 'xlsx_general'
      ? requestedFormat : 'csv';
    const workbook = format === 'xlsx' || format === 'xlsx_general';
    if (!(await canExport(req.account, survey))) {
      await audit(req, 'Ekspor hasil', survey.id, 'ditolak', {
        format,
        reason: 'forbidden_export',
        request_accept: requestAccept(req),
      });
      fail(403, 'forbidden_export', 'Akun ini tidak memiliki izin ekspor pada survei ini.');
    }
    if (format !== 'codebook' && !(await canExportIndividual(req.account, survey))) {
      await audit(req, 'Ekspor hasil', survey.id, 'ditolak', {
        format,
        reason: 'forbidden_export_individual',
        request_accept: requestAccept(req),
      });
      fail(
        403,
        'forbidden_export_individual',
        `Ekspor ${workbook ? 'Excel' : 'CSV'} memuat data per responden; izin membaca jawaban individual atau pengaturan survei menolaknya. Gunakan format=codebook untuk agregat.`,
      );
    }
    // KP-03/BF-07: diverifikasi sebelum header CSV atau baris audit ekspor apa pun, jadi penolakan tetap JSON.
    const label = workbook ? 'Excel' : 'CSV';
    const context = format === 'codebook' ? undefined
      : { recipient: exportContext(req, 'recipient', label), purpose: exportContext(req, 'purpose', label) };
    const requested = typeof req.query.version === 'string' ? req.query.version : '';
    const allVersions = !requested || requested === 'all' ? await everPublishedVersions(survey.id) : null;
    if (allVersions && allVersions.length === 0) fail(409, 'no_published_version', 'Belum ada versi terbit untuk survei ini.');
    const version = allVersions ? allVersions[allVersions.length - 1]! : await resultVersion(survey.id, requested);
    const exportVersions = allVersions ?? [version];
    if (workbook && context) {
      if (format === 'xlsx' && !version.published_at) fail(404, 'version_not_found', 'Versi hasil tidak ditemukan untuk survei ini.');
      await exportSurveyWorkbook(req, res, survey, exportVersions, Boolean(allVersions), await canReadFreeText(req.account, survey), format, context);
      return;
    }
    const versionNumbers = new Map(exportVersions.map((row) => [row.id, row.number]));
    const questions = await questionRows(version.id);
    const includeText = await canReadFreeText(req.account, survey);
    const combinedColumns = allVersions ? await exportColumnsForVersions(exportVersions, includeText) : [];
    if (format === 'codebook' && allVersions) {
      const rows: unknown[][] = [
        ['code', 'label', 'type', 'required', 'section', 'group_code', 'dimension_code', 'direction', 'value', 'value_label', 'empty_meaning', 'versions', 'changed'],
        ...identityCodebookRows(exportVersions, true),
      ];
      for (const column of combinedColumns) {
        const changed = exportColumnChanged(column);
        for (const { question, options, versionIds } of codebookOptionGroups(column)) {
          const present = versionIds.map((id) => versionNumbers.get(id) ?? 0).sort((a, b) => a - b).join('|');
          const base = [
            question.code,
            question.label,
            question.type,
            question.required,
            question.section,
            question.group_code,
            question.dimension_code,
            question.direction,
          ];
          if (options.length === 0) {
            rows.push([...base, '', '', includeText ? 'Tidak dijawab / kosong' : 'Tidak dijawab / kosong (teks dibatasi izin)', present, changed]);
          }
          for (const [index, option] of options.entries()) {
            const { value, label } = exportOptionMeaning(option, index);
            rows.push([
              ...base,
              value,
              label,
              option.value === null
                ? 'Tidak dijawab / kosong; nilai NULL legacy diekspor sebagai nilai posisional'
                : 'Tidak dijawab / kosong',
              present,
              changed,
            ]);
          }
        }
      }
      const filename = `kodebook-${survey.id}-semua-versi.csv`;
      await audit(req, 'Ekspor kodebook', `${survey.id} · semua versi`, 'berhasil', {
        format,
        rows: rows.length - 1,
        includeText,
        individual: false,
        filename,
        questions: combinedColumns.map((column) => column.code),
        request_accept: requestAccept(req),
      });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(csvDocument(rows));
      return;
    }
    if (format === 'codebook') {
      const codebookQuestions = includeText
        ? questions
        : questions.filter((question) => question.type !== 'short_text');
      const rows: unknown[][] = [
        ['survey_version', 'code', 'label', 'type', 'required', 'section', 'group_code', 'dimension_code', 'direction', 'value', 'value_label', 'empty_meaning'],
        ...identityCodebookRows(exportVersions, false),
      ];
      for (const question of questionsGroupedBySection(codebookQuestions)) {
        const options = await optionRows(question.id);
        if (options.length === 0) {
          rows.push([version.number, question.code, question.label, question.type, question.required, question.section, question.group_code, question.dimension_code, question.direction, '', '', includeText ? 'Tidak dijawab / kosong' : 'Tidak dijawab / kosong (teks dibatasi izin)']);
        } else {
          for (const [index, option] of options.entries()) {
            rows.push([
              version.number,
              question.code,
              question.label,
              question.type,
              question.required,
              question.section,
              question.group_code,
              question.dimension_code,
              question.direction,
              option.value ?? index + 1,
              option.label.trim() || String(option.value ?? index + 1),
              option.value === null
                ? 'Tidak dijawab / kosong; nilai NULL legacy diekspor sebagai nilai posisional'
                : 'Tidak dijawab / kosong',
            ]);
          }
        }
      }
      const filename = `kodebook-${survey.id}-v${version.number}.csv`;
      await audit(req, 'Ekspor kodebook', `${survey.id} · v${version.number}`, 'berhasil', {
        format,
        rows: rows.length - 1,
        includeText,
        individual: false,
        filename,
        questions: codebookQuestions.map((question) => question.code),
        request_accept: requestAccept(req),
      });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(csvDocument(rows));
      return;
    }
    const exportColumns = allVersions ? combinedColumns : await exportColumnsForVersions([version], includeText);
    // `surveys` dibaca sekali per ekspor; batch berikutnya hanya membaca `responses`.
    // `organisasi` = id organisasi pemilik survei atau literal `publik`, `cara_masuk` = asal kiriman.
    const organisasi = survey.organization_id ?? 'publik';
    const identityColumns = exportIdentityColumns(exportVersions);
    const header = responseExportHeader(Boolean(allVersions), exportColumns, identityColumns);
    const object = allVersions ? `${survey.id} · semua versi` : `${survey.id} · v${version.number}`;
    const filename = allVersions ? `hasil-${survey.id}-semua-versi.csv` : `hasil-${survey.id}-v${version.number}.csv`;
    // KP-03/BF-07: `context` wajib ada pada jalur CSV; konteks ditulis di setiap baris audit ekspor.
    if (!context) throw new Error('ekspor CSV tanpa konteks recipient/purpose');
    // Fail-closed: jejak audit ditulis sebelum data respons dibaca dan sebelum byte pertama dikirim.
    // Bila INSERT gagal, galat keluar sebagai 500 JSON tanpa isi CSV. Baris ini berstatus 'dimulai' dan
    // satu-satunya yang memuat kolom dan Accept; hasil akhir dan jumlah baris dicatat terpisah di bawah.
    await audit(req, 'Mulai ekspor CSV', object, 'dimulai', {
      format,
      includeText,
      individual: true,
      filename,
      columns: header,
      recipient: context.recipient,
      purpose: context.purpose,
      request_accept: requestAccept(req),
    });
    // Survei individu juga mengirim tautan unduh bertoken ke email akun. Byte CSV yang sama
    // ditangkap selama streaming, bukan lewat pass baca kedua: unduhan langsung tetap satu pass,
    // chunked, dan berhenti saat klien memutus koneksi. Penangkapan dibatasi ukuran artifact email.
    const artifactMaxBytes = survey.organization_id === null ? exportArtifactMaxBytes() : 0;
    const headerText = `${CSV_BOM}${csvLine(header)}${CSV_EOL}`;
    let artifactParts: string[] | null = survey.organization_id === null ? [headerText] : null;
    let artifactBytes = artifactParts ? Buffer.byteLength(headerText, 'utf8') : 0;
    res.setHeader('X-Svara-Export-Email', artifactParts ? 'queued' : 'not_applicable');
    // Baris ditulis per batch; header HTTP baru terkirim bersama batch pertama sehingga galat sebelumnya tetap JSON.
    let text = headerText;
    let rows = 0;
    let stopped: string | undefined;
    // PERF-12/NEW-PO-03: shutdown menandai ekspor berjalan agar berkas terpotong tetap tercatat 'gagal'.
    const auditActor: AuditActor = { account: req.account };
    const streamAudit: RunningExport = { audit: () => audit(auditActor, 'Ekspor CSV', object, 'gagal', {
      format,
      rows: streamAudit.rows,
      includeText,
      individual: true,
      filename,
      recipient: context.recipient,
      purpose: context.purpose,
      reason: 'shutdown',
    }), rows: 0, aborted: false, onAbort: new Set() };
    runningExports.add(streamAudit);
    try {
      for (let after: ResponseDbRow | undefined; ; ) {
        const batch = await responseBatch(survey.id, exportVersions.map((row) => row.id), after);
        const answersByResponse = await answersForResponses(batch.map((response) => response.id));
        if (res.destroyed) break;
        streamAudit.rows = rows;
        for (const response of batch) {
          const answers = answersByResponse.get(response.id) ?? [];
          const line = `${csvLine(exportResponseValues(response, answers, versionNumbers, version.number, organisasi, exportColumns, includeText, identityColumns))}${CSV_EOL}`;
          text += line;
          if (artifactParts) {
            const lineBytes = Buffer.byteLength(line, 'utf8');
            if (artifactBytes + lineBytes > artifactMaxBytes) {
              // Ukuran email dibatasi; unduhan langsung tetap lanjut tanpa artifact.
              artifactParts = null;
            } else {
              artifactParts.push(line);
              artifactBytes += lineBytes;
            }
          }
        }
        if (!res.headersSent) {
          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        }
        // Shutdown membatalkan penantian drain agar baris 'gagal' bisa ditulis sebelum pool ditutup.
        const open = text === '' || (await writeExportChunk(res, text, streamAudit));
        if (streamAudit.aborted) throw new ExportAborted();
        rows += batch.length;
        if (!open || batch.length < EXPORT_BATCH_SIZE) break;
        text = '';
        after = batch[batch.length - 1];
      }
    } catch (error) {
      if (error instanceof ExportAborted) stopped = 'shutdown';
      else if (!res.headersSent) throw error;
      else {
        console.error('[api] ekspor CSV terhenti di tengah aliran', error);
        stopped = 'stream_error';
      }
    } finally {
      runningExports.delete(streamAudit);
    }
    // Shutdown sudah mencatat 'gagal' untuk ekspor yang dipotong; jangan tulis baris final kedua.
    if (streamAudit.aborted) {
      res.destroy();
      return;
    }
    const metadata = { format, rows, includeText, individual: true, filename, recipient: context.recipient, purpose: context.purpose };
    if (stopped || res.destroyed) {
      // Sebagian baris mungkin sudah keluar; putus koneksi agar klien tidak menganggap berkas lengkap.
      res.destroy();
      await audit(req, 'Ekspor CSV', object, 'gagal', { ...metadata, reason: stopped ?? 'client_closed' });
      return;
    }
    await audit(req, 'Ekspor CSV', object, 'berhasil', metadata);
    // Artifact memakai byte yang sudah ditangkap dari stream yang sama; tidak ada pembacaan
    // ulang respons. Bila melewati batas ukuran email, unduhan langsung sudah selesai dan
    // artifact sengaja dilewati dengan catatan operator.
    const captured = artifactParts;
    if (captured) {
      try {
        const artifact = await createExportArtifact({
          surveyId: survey.id,
          purpose: 'survey_export',
          filename,
          content: Buffer.from(captured.join(''), 'utf8'),
          createdBy: req.account.id,
        });
        await enqueueExportArtifactEmail({
          recipientEmail: req.account.email,
          surveyId: survey.id,
          surveyTitle: survey.title,
          artifact,
        });
      } catch (error) {
        console.error('[api] artifact ekspor tidak dapat dibuat atau dikirim', error instanceof Error ? error.message : error);
      }
    } else if (survey.organization_id === null) {
      console.error('[api] artifact ekspor dilewati: melebihi batas ukuran email');
    }
    res.end();
  } catch (error) {
    if (res.headersSent || res.destroyed) {
      console.error('[api] ekspor terhenti di tengah aliran', error);
      res.destroy();
      return;
    }
    sendError(res, error);
  }
});

function parseOffset(raw: unknown): number {
  if (raw === undefined) return 0;
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d+$/.test(value)) {
    fail(422, 'validation_error', 'offset harus berupa bilangan bulat nol atau lebih.', { field: 'offset' });
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    fail(422, 'validation_error', 'offset harus berupa bilangan bulat nol atau lebih.', { field: 'offset' });
  }
  return parsed;
}

surveysRouter.get('/surveys/:id/responses', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    if (!rateLimit({ key: `responses-read:${req.account.id}`, limit: 600, windowMs: 60 * 60 * 1000 })) {
      fail(429, 'rate_limited', 'Terlalu banyak pembacaan jawaban individual dalam satu jam. Coba lagi nanti.');
    }
    const survey = await requireSurvey(req.params.id);
    if (!(await canReadIndividual(req.account, survey))) {
      await audit(req, 'Baca jawaban individual', survey.id, 'ditolak');
      fail(403, 'forbidden_individual', 'Akun ini tidak memiliki izin membaca jawaban individual.');
    }
    const requested = typeof req.query.version === 'string' ? req.query.version : '';
    const includeText = await canReadFreeText(req.account, survey);
    const limit = parseLimit(req.query.limit);
    const offset = parseOffset(req.query.offset);
    if (!requested || requested === 'all') {
      const versions = await everPublishedVersions(survey.id);
      if (versions.length === 0) fail(409, 'no_published_version', 'Belum ada versi terbit untuk survei ini.');
      const ids = versions.map((version) => version.id);
      const marks = ids.map(() => '?').join(',');
      const total = (await get<{ count: number }>(
        `SELECT COUNT(*) AS count FROM responses WHERE survey_id = ? AND version_id IN (${marks})`,
        survey.id,
        ...ids,
      ))?.count ?? 0;
      const rows = await all<ResponseDbRow>(
        `SELECT r.*, ${RESPONSE_IDENTITY_SQL}
           FROM responses r LEFT JOIN respondents p ON p.id = r.respondent_id
          WHERE r.survey_id = ? AND r.version_id IN (${marks})
          ORDER BY r.submitted_at DESC, r.id DESC LIMIT ? OFFSET ?`,
        survey.id,
        ...ids,
        limit,
        offset,
      );
      const byVersion = new Map(versions.map((version) => [version.id, version]));
      const answersByResponse = await answersForResponses(rows.map((response) => response.id));
      await audit(req, 'Baca jawaban individual', `${survey.id} · semua versi`, 'berhasil', { count: rows.length, includeText });
      res.json({
        data: rows.map((response) => ({
          ...responseWithIdentity(response, byVersion.get(response.version_id)!),
          version_number: byVersion.get(response.version_id)?.number,
          answers: (answersByResponse.get(response.id) ?? []).map((answer) => ({
            question_code: answer.question_code,
            option_id: answer.option_id,
            value: answer.value,
            text: includeText ? answer.text : null,
            skipped: answer.skipped === 1,
          })),
        })),
        pagination: { total, limit, offset },
      });
      return;
    }
    const version = await resultVersion(survey.id, requested);
    const total = (await get<{ count: number }>(
      'SELECT COUNT(*) AS count FROM responses WHERE survey_id = ? AND version_id = ?',
      survey.id,
      version.id,
    ))?.count ?? 0;
    const rows = await all<ResponseDbRow>(
      `SELECT r.*, ${RESPONSE_IDENTITY_SQL}
         FROM responses r LEFT JOIN respondents p ON p.id = r.respondent_id
        WHERE r.survey_id = ? AND r.version_id = ? ORDER BY r.submitted_at DESC, r.id DESC LIMIT ? OFFSET ?`,
      survey.id,
      version.id,
      limit,
      offset,
    );
    const answersByResponse = await answersForResponses(rows.map((response) => response.id));
    await audit(req, 'Baca jawaban individual', `${survey.id} · v${version.number}`, 'berhasil', { count: rows.length, includeText });
    res.json({
      data: rows.map((response) => ({
        ...responseWithIdentity(response, version),
        version_number: version.number,
        answers: (answersByResponse.get(response.id) ?? []).map((answer) => ({
          question_code: answer.question_code,
          option_id: answer.option_id,
          value: answer.value,
          text: includeText ? answer.text : null,
          skipped: answer.skipped === 1,
        })),
      })),
      pagination: { total, limit, offset },
    });
  } catch (error) {
    sendError(res, error);
  }
});

function parseImageUploadBody(body: unknown): { ownerType: 'question' | 'survey'; ownerKey: string; altText: string | null; bytes: Buffer } {
  const row = (body ?? {}) as Record<string, unknown>;
  if (row.owner_type === 'section') {
    fail(422, 'section_images_deprecated', 'Gambar pada tab Bagian tidak lagi tersedia. Gunakan gambar pertanyaan atau banner survei.', { field: 'owner_type' });
  }
  const ownerType = row.owner_type === 'question' || row.owner_type === 'survey' ? row.owner_type : null;
  if (!ownerType) fail(422, 'validation_error', 'owner_type harus question atau survey.', { field: 'owner_type' });
  const ownerKey = typeof row.owner_key === 'string' ? row.owner_key.trim() : '';
  if (!ownerKey || ownerKey.length > 120) fail(422, 'validation_error', 'owner_key wajib diisi.', { field: 'owner_key' });
  if (ownerType === 'survey' && ownerKey !== 'banner') {
    fail(422, 'validation_error', "Banner survei memakai owner_key 'banner'.", { field: 'owner_key' });
  }
  const altText = typeof row.alt_text === 'string' ? row.alt_text.trim().slice(0, 500) : null;
  const encoded = typeof row.file_base64 === 'string' ? row.file_base64.replace(/^data:[^,]+,/, '').replace(/\s/gu, '') : '';
  if (!encoded) fail(422, 'validation_error', 'file_base64 wajib diisi.', { field: 'file' });
  const bytes = Buffer.from(encoded, 'base64');
  if (!bytes.length) fail(422, 'validation_error', 'file_base64 bukan base64 yang valid.', { field: 'file' });
  return { ownerType, ownerKey, altText: altText || null, bytes };
}

/**
 * Gambar dari versi terbit dikunci pada draf lanjutan, kecuali penghapusan salinan banner.
 * Metadata draf memakai id baru setelah copy, jadi storage_key + owner adalah identitas yang stabil.
 */
async function imageLockedByPublishedVersion(row: SurveyImageRow): Promise<boolean> {
  const locked = await get<{ locked: number }>(
    `SELECT 1 AS locked
       FROM survey_images published_image
       JOIN survey_versions published_version ON published_version.id = published_image.version_id
      WHERE published_image.survey_id = ?
        AND published_image.owner_type = ?
        AND published_image.owner_key = ?
        AND published_image.storage_key = ?
        AND published_version.published_at IS NOT NULL
      LIMIT 1`,
    row.survey_id,
    row.owner_type,
    row.owner_key,
    row.storage_key,
  );
  return locked !== undefined;
}

function failPublishedImageLocked(): never {
  fail(409, 'published_image_locked', 'Gambar ini sudah menjadi bagian versi yang pernah terbit dan tidak dapat dihapus atau diganti. Tambahkan gambar baru pada pertanyaan baru atau gunakan banner lain sebelum publikasi pertama.', { retryable: false });
}

async function ensureEditableImageDraft(surveyId: string, noticeVersion: string): Promise<string> {
  const source = editorVersion(await versionRows(surveyId));
  if (!source) fail(409, 'no_version', 'Survei belum memiliki versi.');
  return source.status === 'draft' ? source.id : copyImageDraft(surveyId, noticeVersion, source);
}

async function copyImageDraft(surveyId: string, noticeVersion: string, source: VersionDbRow): Promise<string> {
  const target = await createDraft(surveyId, noticeVersion, source);
  await writeDraftQuestions(target.id, await questionInputsFor(source.id));
  await copySurveyImages(source.id, target.id, surveyId);
  if (source.published_at === null) await moveImportReview(source.id, target.id);
  return target.id;
}

surveysRouter.post('/surveys/:id/images', async (req: AuthedRequest, res: Response) => {
  let replacedStorageKey: string | null = null;
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    const survey = await requireManageSurvey(req.account, req.params.id);
    const input = parseImageUploadBody(req.body);
    const inspected = validateImageUpload(input.bytes);
    const notice = await noticeVersionFor(survey.organization_id);
    const imageId = newImageId();
    const storageKey = imageObjectKey(imageId, inspected.mimeType);
    const row = await withTx(async () => {
      // Serialkan dengan simpan draf agar gambar tidak menempel pada pertanyaan yang sedang dibuang.
      const locked = await lockSurvey(survey.id, 'NO KEY UPDATE');
      const now = nowIso();
      const versionId = await ensureEditableImageDraft(survey.id, notice.notice_version);
      const exists = input.ownerType === 'survey'
        ? { id: 'survey' }
        : await get('SELECT id FROM questions WHERE version_id = ? AND code = ?', versionId, input.ownerKey);
      if (!exists) fail(422, 'image_owner_not_found', 'Pertanyaan tujuan gambar tidak ditemukan. Simpan draf lalu coba lagi.');
      const previous = await get<SurveyImageRow>('SELECT * FROM survey_images WHERE version_id = ? AND owner_type = ? AND owner_key = ?', versionId, input.ownerType, input.ownerKey);
      if (previous && await imageLockedByPublishedVersion(previous)) failPublishedImageLocked();
      replacedStorageKey = previous?.storage_key ?? null;
      if (previous) await run('DELETE FROM survey_images WHERE id = ?', previous.id);
      await objectStorage().put(storageKey, input.bytes, { contentType: inspected.mimeType });
      await run(
        `INSERT INTO survey_images (id, survey_id, version_id, owner_type, owner_key, storage_key, mime_type, size_bytes, width, height, alt_text, sha256, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        imageId, survey.id, versionId, input.ownerType, input.ownerKey, storageKey, inspected.mimeType,
        input.bytes.length, inspected.width, inspected.height, input.altText, inspected.sha256, now, now,
      );
      await run('UPDATE surveys SET updated_at = ? WHERE id = ?', now, survey.id);
      return { id: imageId, version_id: versionId, revision: { previous_updated_at: locked.updated_at, updated_at: now } };
    });
    if (replacedStorageKey) await cleanupUnreferencedImageObjects([replacedStorageKey]);
    await audit(req, 'Unggah gambar survei', survey.id, 'berhasil', { owner_type: input.ownerType, owner_key: input.ownerKey });
    res.status(201).json({ data: { image_id: row.id, version_id: row.version_id, detail: { ...await detailFor(survey.id), revision: row.revision } } });
  } catch (error) {
    sendError(res, error);
  }
});

surveysRouter.patch('/surveys/:id/images/:imageId', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    const survey = await requireManageSurvey(req.account, req.params.id);
    const altText = typeof req.body?.alt_text === 'string' && req.body.alt_text.trim() ? req.body.alt_text.trim().slice(0, 500) : null;
    await withTx(async () => {
      const existing = await get<SurveyImageRow>(
        `SELECT * FROM survey_images WHERE id = ? AND survey_id = ?
         AND version_id IN (SELECT id FROM survey_versions WHERE survey_id = ? AND status = 'draft')`,
        req.params.imageId, survey.id, survey.id,
      );
      if (!existing) fail(404, 'image_not_found', 'Gambar draf tidak ditemukan.');
      if (await imageLockedByPublishedVersion(existing)) failPublishedImageLocked();
      const rows = await all<SurveyImageRow>(
        `UPDATE survey_images SET alt_text = ?, updated_at = ? WHERE id = ? AND survey_id = ?
         AND version_id IN (SELECT id FROM survey_versions WHERE survey_id = ? AND status = 'draft')
         RETURNING *`,
        altText, nowIso(), req.params.imageId, survey.id, survey.id,
      );
      const row = rows[0];
      if (!row) fail(404, 'image_not_found', 'Gambar draf tidak ditemukan.');
      await audit(req, 'Ubah gambar survei', survey.id, 'berhasil', { owner_type: row.owner_type, owner_key: row.owner_key });
    });
    res.json({ data: await detailFor(survey.id) });
  } catch (error) {
    sendError(res, error);
  }
});

surveysRouter.delete('/surveys/:id/images/:imageId', async (req: AuthedRequest, res: Response) => {
  let storageKey: string | null = null;
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    const survey = await requireManageSurvey(req.account, req.params.id);
    const revision = await withTx(async () => {
      // Serialkan dengan publikasi agar baris yang dihapus tidak pernah menjadi bagian versi terbit.
      const locked = await lockSurvey(survey.id, 'NO KEY UPDATE');
      const row = await get<SurveyImageRow>('SELECT * FROM survey_images WHERE id = ? AND survey_id = ?', req.params.imageId, survey.id);
      if (!row) fail(404, 'image_not_found', 'Gambar draf tidak ditemukan.');
      const isBanner = row.owner_type === 'survey' && row.owner_key === 'banner';
      const source = editorVersion(await versionRows(survey.id));
      let target = row;
      if (!source || row.version_id !== source.id) fail(404, 'image_not_found', 'Gambar draf tidak ditemukan.');
      if (source.status !== 'draft') {
        // Dari versi yang pernah terbit hanya banner yang boleh dibuang; draf arsip dapat disunting seluruhnya.
        if (!isBanner && source.published_at !== null) fail(404, 'image_not_found', 'Gambar draf tidak ditemukan.');
        const notice = await noticeVersionFor(survey.organization_id);
        const draftId = await copyImageDraft(survey.id, notice.notice_version, source);
        const copy = await get<SurveyImageRow>(
          'SELECT * FROM survey_images WHERE version_id = ? AND owner_type = ? AND owner_key = ?',
          draftId, row.owner_type, row.owner_key,
        );
        if (!copy) fail(404, 'image_not_found', 'Gambar draf tidak ditemukan.');
        target = copy;
      }
      if (!isBanner && await imageLockedByPublishedVersion(target)) failPublishedImageLocked();
      storageKey = target.storage_key;
      await run('DELETE FROM survey_images WHERE id = ?', target.id);
      const now = nowIso();
      await run('UPDATE surveys SET updated_at = ? WHERE id = ?', now, survey.id);
      await audit(req, 'Hapus gambar survei', survey.id, 'berhasil', { owner_type: row.owner_type, owner_key: row.owner_key });
      return { previous_updated_at: locked.updated_at, updated_at: now };
    });
    if (storageKey) await cleanupUnreferencedImageObjects([storageKey]);
    res.json({ data: { ...await detailFor(survey.id), revision } });
  } catch (error) {
    sendError(res, error);
  }
});

surveysRouter.get('/surveys/:id/images/:imageId/file', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    // Formulir dapat memuat banyak gambar sekaligus; 300/10 menit per akun menyisakan pemakaian normal.
    if (!rateLimit({ key: `survey-image-account:${req.account.id}`, limit: 300, windowMs: 10 * 60 * 1000 })) {
      fail(429, 'rate_limited', 'Terlalu banyak permintaan. Coba lagi nanti.');
    }
    const survey = await requireSurvey(req.params.id);
    if (!(await canReadSurveyMetadata(req.account, survey))) fail(403, 'forbidden_survey', 'Anda tidak memiliki akses ke survei ini.');
    const row = await get<SurveyImageRow>('SELECT * FROM survey_images WHERE id = ? AND survey_id = ?', req.params.imageId, survey.id);
    if (!row) fail(404, 'image_not_found', 'Gambar tidak ditemukan.');
    const object = await objectStorage().get(row.storage_key);
    if (!object) fail(404, 'image_not_found', 'Berkas gambar tidak ditemukan.');
    if (object.size !== null && object.size !== row.size_bytes) {
      console.error(`[api] ukuran gambar ${row.id} tidak cocok dengan basis data`);
      fail(409, 'image_mismatch', 'Gambar sedang tidak dapat ditampilkan.');
    }
    res.setHeader('Content-Type', row.mime_type);
    res.setHeader('Content-Length', String(row.size_bytes));
    res.setHeader('Cache-Control', 'private, no-store');
    await pipeStoredObject(res, object);
  } catch (error) {
    sendError(res, error);
  }
});
