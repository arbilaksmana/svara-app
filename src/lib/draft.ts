import { useCallback, useEffect, useState } from 'react';
import type { ConsentPayload, ReceiptData } from './api';
import { customIdentityKey, visibleIdentityFields, type IdentityFields } from '../../server/identity-schema';
import { EMPTY_IDENTITY, type IdentityDraft } from './respondent-identity';

export type DraftValue = {
  optionId: string | null;
  text: string;
  questionType?: string;
  optionLabel?: string;
  optionValue?: number | null;
};

export interface StoredReceipt {
  receipt: ReceiptData;
  key: string;
}

const DRAFT_PREFIX = 'svara.draft.';
const CONSENT_PREFIX = 'svara.consent.';
const IDEMPOTENCY_PREFIX = 'svara.idempotency.';
const RECEIPT_PREFIX = 'svara.receipt.';
const RESPONDENT_EMAIL_PREFIX = 'svara.respondent-email.';
const RESPONDENT_IDENTITY_PREFIX = 'svara.respondent-identity.';
const FLOW_PREFIX = 'svara.flow.'
const FEEDBACK_PENDING_KEY = 'svara.feedback-pending';
const FEEDBACK_HANDOFF_PREFIX = 'svara.feedback-handoff.';
const FEEDBACK_TTL_MS = 15 * 60 * 1000;
export type FeedbackIdentity = Pick<IdentityDraft, 'name' | 'email'>;

function readJson(key: string): unknown {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    // Penyimpanan lokal rusak diabaikan; draft dimulai kosong.
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Kuota atau mode privat: draft tetap hidup di memori selama halaman terbuka.
  }
}

function removeKey(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Tanpa akses penyimpanan tidak ada data token yang tertinggal di perangkat.
  }
}

/** Semua kunci `prefix + token + '.' + nomor versi` milik satu token, tanpa kunci token lain. */
function versionKeys(prefix: string, token: string): string[] {
  const base = `${prefix}${token}.`;
  try {
    const keys: string[] = [];
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const key = sessionStorage.key(i);
      if (key?.startsWith(base) && /^\d+$/.test(key.slice(base.length))) keys.push(key);
    }
    return keys;
  } catch {
    // Tanpa akses penyimpanan tidak ada data token yang tertinggal di perangkat.
    return [];
  }
}

function removeVersions(prefix: string, token: string): void {
  for (const key of versionKeys(prefix, token)) removeKey(key);
}

export function readConsent(token: string): ConsentPayload | null {
  const consent = readJson(CONSENT_PREFIX + token) as Partial<ConsentPayload> | null;
  return consent?.respondent_click && consent.consent_id ? (consent as ConsentPayload) : null;
}

/**
 * Persetujuan yang ditolak server tidak akan pernah diterima lagi untuk sesi ini (kedaluwarsa,
 * sesi berbeda, bukti pendukung kini wajib, atau pemberitahuan/syarat diperbarui). Hanya persetujuannya
 * yang dihapus — draft jawaban dan kunci kirim token ini sengaja dipertahankan agar responden cukup
 * menyetujui ulang dari pengantar tanpa kehilangan isian. Tanpa ini pengantar menganggap consent basi
 * masih sah dan mengirim responden bolak-balik ke formulir yang selalu menolaknya.
 */
export function invalidateConsent(token: string): void {
  removeKey(CONSENT_PREFIX + token);
}

/** Perbarui token versi yang terakhir direview responden tanpa membuang consent/draft. */
export function updateConsentVersion(token: string, consentVersion: string): void {
  const consent = readConsent(token);
  if (consent) writeJson(CONSENT_PREFIX + token, { ...consent, consent_version: consentVersion });
}

const UPDATED_PREFIX = 'svara.survey-updated.';
const UPDATED_QUESTIONS_PREFIX = 'svara.survey-updated-questions.';
const RENEWAL_PREFIX = 'svara.consent-renewal.';

export interface SurveyUpdatedQuestionMarks {
  changed: string[];
  added: string[];
}

function codeList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

export function markSurveyUpdated(token: string): void {
  writeJson(UPDATED_PREFIX + token, true);
}

export function consumeSurveyUpdated(token: string): boolean {
  const value = readJson(UPDATED_PREFIX + token) === true;
  removeKey(UPDATED_PREFIX + token);
  return value;
}

export function markSurveyUpdatedQuestions(token: string, marks: SurveyUpdatedQuestionMarks): void {
  writeJson(UPDATED_QUESTIONS_PREFIX + token, marks);
}

export function consumeSurveyUpdatedQuestions(token: string): SurveyUpdatedQuestionMarks {
  const stored = readJson(UPDATED_QUESTIONS_PREFIX + token) as Partial<SurveyUpdatedQuestionMarks> | null;
  removeKey(UPDATED_QUESTIONS_PREFIX + token);
  return { changed: codeList(stored?.changed), added: codeList(stored?.added) };
}

export function markConsentRenewal(token: string): void {
  writeJson(RENEWAL_PREFIX + token, true);
}

export function consumeConsentRenewal(token: string): boolean {
  const value = readJson(RENEWAL_PREFIX + token) === true;
  removeKey(RENEWAL_PREFIX + token);
  return value;
}

export function readRespondentIdentity(token: string): IdentityDraft {
  const stored = readJson(RESPONDENT_IDENTITY_PREFIX + token) as Partial<IdentityDraft> | null;
  const legacyEmail = stored === null ? readJson(RESPONDENT_EMAIL_PREFIX + token) : null;
  return {
    ...Object.fromEntries(Object.entries(stored ?? {}).filter(([key, value]) => customIdentityKey(key) && typeof value === 'string')),
    name: typeof stored?.name === 'string' ? stored.name : '',
    email: typeof stored?.email === 'string' ? stored.email : typeof legacyEmail === 'string' ? legacyEmail : '',
    gender: typeof stored?.gender === 'string' ? stored.gender : '',
    age: typeof stored?.age === 'string' ? stored.age : '',
  };
}

export function writeRespondentIdentity(token: string, identity: IdentityDraft): void {
  removeKey(RESPONDENT_EMAIL_PREFIX + token);
  if (Object.values(identity).some(Boolean)) writeJson(RESPONDENT_IDENTITY_PREFIX + token, identity);
  else removeKey(RESPONDENT_IDENTITY_PREFIX + token);
}

export function clearRespondentIdentity(token: string): void {
  removeKey(RESPONDENT_EMAIL_PREFIX + token);
  removeKey(RESPONDENT_IDENTITY_PREFIX + token);
}

function keepVisibleIdentity(identity: IdentityDraft, fields: IdentityFields): IdentityDraft {
  return {
    ...EMPTY_IDENTITY,
    ...Object.fromEntries(visibleIdentityFields(fields).map(({ key }) => [key, identity[key] ?? ''])),
  };
}

export function useRespondentIdentity(token: string, fields?: IdentityFields) {
  const [draft, setDraft] = useState(() => readRespondentIdentity(token));
  useEffect(() => { setDraft(readRespondentIdentity(token)); }, [token]);
  useEffect(() => {
    if (!fields) return;
    const stored = readRespondentIdentity(token);
    const visible = keepVisibleIdentity(stored, fields);
    if (Object.entries(stored).some(([key, value]) => value && !visible[key as keyof IdentityDraft])) {
      writeRespondentIdentity(token, visible);
    }
  }, [token, fields]);
  const visible = fields ? keepVisibleIdentity(draft, fields) : draft;
  const setField = (key: keyof IdentityDraft, value: string) => {
    const next = { ...visible, [key]: value };
    setDraft(next);
    writeRespondentIdentity(token, next);
  };
  return [visible, setField] as const;
}

export function hasUnsentAttempt(token: string): boolean {
  return readConsent(token) !== null
    || Object.values(readRespondentIdentity(token)).some(Boolean)
    || versionKeys(DRAFT_PREFIX, token).length > 0
    || versionKeys(IDEMPOTENCY_PREFIX, token).length > 0;
}

/** Draft token ini berisi setidaknya satu jawaban; persetujuan atau kunci kirim saja tidak dihitung. */
export function hasDraft(token: string): boolean {
  return versionKeys(DRAFT_PREFIX, token).some((key) =>
    Object.values(readDraft(key)).some((value) => value?.optionId != null || (value?.text ?? '').trim() !== ''),
  );
}

/** Tandai perpindahan dari alur pengantar atau formulir sendiri; tanda sekali pakai untuk satu kedatangan. */
export function markFlowEntry(token: string): void {
  writeJson(FLOW_PREFIX + token, true);
}

export function clearFlowEntry(token: string): void {
  removeKey(FLOW_PREFIX + token);
}

/**
 * Masuk langsung (deep link, reload, atau tab yang sama oleh orang lain) ke /form atau /review tidak boleh
 * mewarisi persetujuan dan draf responden sebelumnya diam-diam: pengguna harus memilih lanjut atau mulai baru.
 */
export function attemptGateNeeded(token: string): boolean {
  return hasUnsentAttempt(token) && readJson(FLOW_PREFIX + token) !== true;
}

/**
 * Hapus persetujuan, draft, kunci kirim, dan bukti milik satu token tanpa menyentuh token lain.
 * "Mulai sebagai responden baru" memakai ini agar bukti orang sebelumnya tidak tampil lagi di tab yang
 * sama (SEC-07); `completeSubmission` menyimpan bukti sesudah pembersihan.
 */
export function discardAttempt(token: string): void {
  removeKey(CONSENT_PREFIX + token);
  removeKey(RESPONDENT_EMAIL_PREFIX + token);
  removeKey(RESPONDENT_IDENTITY_PREFIX + token);
  removeVersions(DRAFT_PREFIX, token);
  removeVersions(IDEMPOTENCY_PREFIX, token);
  removeKey(FLOW_PREFIX + token);
  removeKey(RECEIPT_PREFIX + token);
}

/**
 * Persetujuan dari pengantar memulai pengisian baru pada token ini: bukti, draft, dan kunci kirim sebelumnya
 * tidak ikut terbawa ke orang berikutnya di tab yang sama. `resume` dipakai hanya setelah responden memilih
 * melanjutkan isiannya sendiri; draft dan kunci kirimnya dipertahankan agar retry identik sebelum bukti tetap
 * memakai kunci yang sama. Persetujuan tetap divalidasi server saat pengiriman.
 */
export function writeConsent(token: string, consent: ConsentPayload, { resume = false }: { resume?: boolean } = {}): void {
  removeKey(RECEIPT_PREFIX + token);
  if (!resume) discardAttempt(token);
  writeJson(CONSENT_PREFIX + token, consent);
}

/** Kunci idempotensi per token dan versi; retry dipakai ulang dengan kunci yang sama sampai bukti diterima. */
export function submissionKey(token: string, versionNumber: number, retryOnly: boolean): string | null {
  const key = `${IDEMPOTENCY_PREFIX}${token}.${versionNumber}`;
  try {
    const existing = sessionStorage.getItem(key);
    if (existing) return existing;
    if (retryOnly) return null;
    const created = crypto.randomUUID();
    sessionStorage.setItem(key, created);
    return created;
  } catch {
    return retryOnly ? null : crypto.randomUUID();
  }
}

type FeedbackPrefill = FeedbackIdentity & { expiresAt: number };
type FeedbackPending = FeedbackPrefill & { token: string; receiptId: string };

function feedbackPrefill(value: Partial<FeedbackPrefill> | null): FeedbackIdentity | null {
  if (typeof value?.expiresAt !== 'number' || value.expiresAt <= Date.now()) return null;
  if (typeof value.name !== 'string' || typeof value.email !== 'string') return null;
  return { name: value.name, email: value.email };
}

/** Undangan hanya berlaku untuk bukti yang baru diterbitkan, bukan bukti lama. */
export function markFeedbackPending(token: string, receiptId: string, { name, email }: FeedbackIdentity): void {
  writeJson(FEEDBACK_PENDING_KEY, { token, receiptId, name, email, expiresAt: Date.now() + FEEDBACK_TTL_MS });
}

export function consumeFeedbackPending(token: string, receiptId: string): FeedbackIdentity | null {
  const stored = readJson(FEEDBACK_PENDING_KEY) as Partial<FeedbackPending> | null;
  if (stored?.token !== token) return null;
  removeKey(FEEDBACK_PENDING_KEY);
  return stored.receiptId === receiptId ? feedbackPrefill(stored) : null;
}

/** Simpan terpisah dari draf supaya pengantar tidak mengira ada isian yang tertinggal. */
export function writeFeedbackHandoff(target: Pick<Window, 'sessionStorage'>, token: string, { name, email }: FeedbackIdentity): void {
  if (!name && !email) return;
  try {
    target.sessionStorage.setItem(FEEDBACK_HANDOFF_PREFIX + token, JSON.stringify({
      name, email, expiresAt: Date.now() + FEEDBACK_TTL_MS,
    }));
  } catch {
    // Jika penyimpanan tidak tersedia, responden masih bisa mengisi secara manual.
  }
}

export function consumeFeedbackHandoff(token: string): FeedbackIdentity | null {
  const key = FEEDBACK_HANDOFF_PREFIX + token;
  const stored = readJson(key) as Partial<FeedbackPrefill> | null;
  removeKey(key);
  return feedbackPrefill(stored);
}

export function readReceipt(token: string): StoredReceipt | null {
  const stored = readJson(RECEIPT_PREFIX + token) as Partial<StoredReceipt> | null;
  return stored?.receipt?.response_id && stored.key ? (stored as StoredReceipt) : null;
}

export function saveReceipt(token: string, receipt: ReceiptData, key: string): void {
  writeJson(RECEIPT_PREFIX + token, { receipt, key });
}

/**
 * Respons final diterima: bukti disimpan untuk token ini, lalu persetujuan, draft, dan kunci idempotensi
 * token itu dihapus agar responden berikutnya di tab yang sama mulai dari pengantar dengan kunci baru.
 */
export function completeSubmission(token: string, receipt: ReceiptData, key: string): void {
  discardAttempt(token);
  saveReceipt(token, receipt, key);
}

function readDraft(key: string | null): Record<string, DraftValue> {
  const parsed = key ? readJson(key) : null;
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, DraftValue>) : {};
}

function migratePreviousDraft(token: string, version: number | null, key: string | null): Record<string, DraftValue> {
  if (!key || version === null) return {};
  const current = readDraft(key);
  if (Object.keys(current).length > 0) return current;
  const previous = versionKeys(DRAFT_PREFIX, token)
    .filter((candidate) => candidate !== key)
    .sort((a, b) => Number(b.slice(b.lastIndexOf('.') + 1)) - Number(a.slice(a.lastIndexOf('.') + 1)))[0];
  if (!previous) return current;
  const migrated = readDraft(previous);
  if (Object.keys(migrated).length > 0) writeJson(key, migrated);
  return migrated;
}

/**
 * Draft lokal untuk mengikuti alur intro → form → tinjau → bukti.
 * Ini bukan penyimpanan server dan tidak menggantikan transaksi PRD §6.1.
 */
export function useDraft(token: string, version: number | null, questionCodes: string[]) {
  const key = version === null ? null : `${DRAFT_PREFIX}${token}.${version}`;
  const [draft, setDraft] = useState<Record<string, DraftValue>>(() => {
    const stored = migratePreviousDraft(token, version, key);
    const base: Record<string, DraftValue> = {};
    for (const code of questionCodes) {
      base[code] = stored[code] ?? { optionId: null, text: '' };
    }
    return base;
  });

  useEffect(() => {
    const stored = migratePreviousDraft(token, version, key);
    const next: Record<string, DraftValue> = {};
    for (const code of questionCodes) {
      next[code] = stored[code] ?? { optionId: null, text: '' };
    }
    setDraft(next);
    // Kode pertanyaan berubah setelah konteks server selesai dimuat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, questionCodes.join('|')]);

  const setOption = useCallback((code: string, optionId: string | null, meta?: { questionType: string; optionLabel?: string; optionValue?: number | null }) => {
    setDraft((prev) => {
      const entry = optionId === null
        ? { text: prev[code]?.text ?? '', optionId: null, ...(meta?.questionType ? { questionType: meta.questionType } : {}) }
        : { ...prev[code], optionId, ...(meta ?? {}) };
      const next = { ...prev, [code]: entry };
      if (key) writeJson(key, { ...readDraft(key), ...next });
      return next;
    });
  }, [key]);

  const setText = useCallback((code: string, text: string, questionType?: string) => {
    setDraft((prev) => {
      const next = { ...prev, [code]: { ...prev[code], text, ...(questionType ? { questionType } : {}) } };
      if (key) writeJson(key, { ...readDraft(key), ...next });
      return next;
    });
  }, [key]);

  return { draft, setOption, setText };
}
