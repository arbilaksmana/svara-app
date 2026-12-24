import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement, isValidElement, type ElementType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime.js';
import { PathnameContext, SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime.js';
import { ToastProvider } from '../../src/components/Toast.tsx';
import { ConfirmDialog } from '../../src/components/ui.tsx';
import { HomePage } from '../../src/screens/Landing.tsx';
import * as respondent from '../../src/screens/Respondent.tsx';
import { ResultsPage } from '../../src/screens/CreatorData.tsx';
import { PreviewCanvas, loadDraft } from '../../src/screens/creator-workspace.tsx';
import { LegalTocNav, PrivacyPage, TermsPage } from '../../src/screens/Public.tsx';
import * as storage from '../../src/lib/draft.ts';
import { loadBootstrap } from '../../src/lib/store.ts';
import { ApiError, type BootstrapData, type ConsentPayload, type PublicContextData, type ReceiptData } from '../../src/lib/api.ts';

class MemoryStorage implements Storage {
  #items = new Map<string, string>();
  get length() { return this.#items.size; }
  clear() { this.#items.clear(); }
  getItem(key: string) { return this.#items.get(key) ?? null; }
  key(index: number) { return [...this.#items.keys()][index] ?? null; }
  removeItem(key: string) { this.#items.delete(key); }
  setItem(key: string, value: string) { this.#items.set(key, String(value)); }
}

beforeEach(() => {
  Object.defineProperty(globalThis, 'sessionStorage', { value: new MemoryStorage(), configurable: true, writable: true });
});

const unexpectedNavigation = () => { throw new Error('Render tidak boleh melakukan navigasi'); };
const router = {
  back: unexpectedNavigation, forward: unexpectedNavigation, refresh: unexpectedNavigation,
  hmrRefresh: unexpectedNavigation, push: unexpectedNavigation, replace: unexpectedNavigation,
  prefetch: unexpectedNavigation, bfcacheId: 'test',
};

function render(node: ReactNode, pathname = '/'): string {
  return renderToStaticMarkup(
    createElement(AppRouterContext.Provider, { value: router },
      createElement(PathnameContext.Provider, { value: pathname },
        createElement(SearchParamsContext.Provider, { value: new URLSearchParams() },
          createElement(ToastProvider, null, node)))),
  );
}

const visibleText = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const count = (html: string, pattern: RegExp) => [...html.matchAll(pattern)].length;
const mainOf = (html: string) => {
  const main = /<main\b[\s\S]*<\/main>/.exec(html)?.[0];
  assert.ok(main, 'Halaman harus merender <main>');
  return main;
};

/* HTML landing yang dikirim server sebelum bootstrap klien berjalan (modul store masih berisi data bawaan). */
const LANDING_SSR = mainOf(render(createElement(HomePage)));

/* Mockup ilustrasi statis di #kemampuan (aria-hidden) sengaja memakai label status kanonis; yang dijaga adalah data fixture. */
const withoutCapabilityMockups = (html: string) => html.replace(/<section id="kemampuan"[\s\S]*?<\/section>/, '');

const FIXTURE_PANEL = [/INSTRUMEN CONTOH/, /Riwayat versi/, /item pada versi aktif/, /<table\b/];

function assertNoDemoPanel(html: string, when: string) {
  for (const pattern of FIXTURE_PANEL) {
    assert.doesNotMatch(html, pattern, `${when}: landing tamu tidak boleh memuat panel contoh (${pattern})`);
  }
}

const EMPTY_BOOTSTRAP: BootstrapData = {
  account: null, surveys: [], versions: [], profiles: [], notices: [], surveyProfiles: {}, questions: [], options: [],
  invitations: [], publicLinks: [], assignments: [], settings: {}, grants: [], accounts: [], organizations: [], auditLogs: [],
  integrationEvents: [], dataRequests: [], serverTime: '2026-11-23T02:00:00Z',
};

/* ---------------- NEW-UX-C + sisa UIX-09 ---------------- */

test('NEW-UX-C: HTML SSR landing tamu tidak memuat panel contoh dari fixture klien', () => {
  assertNoDemoPanel(LANDING_SSR, 'HTML SSR');
  assert.doesNotMatch(withoutCapabilityMockups(LANDING_SSR), />Terbit</, 'HTML SSR tidak boleh menampilkan lencana "Terbit" dari data rekaan');
});

test('NEW-UX-C: bootstrap gagal tidak memunculkan panel contoh dan tata letaknya sama dengan HTML SSR', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('fetch failed'); });
  await loadBootstrap();
  const html = mainOf(render(createElement(HomePage)));
  assertNoDemoPanel(html, 'Bootstrap gagal');
  assert.equal(html, LANDING_SSR, 'Bootstrap gagal tidak boleh mengubah isi landing tamu dibanding HTML SSR');
});

test('NEW-UX-C: bootstrap tamu berhasil tidak menggeser tata letak (tidak ada blok yang muncul lalu hilang)', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: EMPTY_BOOTSTRAP }));
  await loadBootstrap();
  const html = mainOf(render(createElement(HomePage)));
  assertNoDemoPanel(html, 'Sesudah bootstrap tamu');
  assert.equal(html, LANDING_SSR, 'Isi landing tamu sesudah bootstrap harus sama dengan HTML SSR');
  for (const label of ['Sangat tidak setuju', 'Sangat setuju']) {
    assert.match(html, new RegExp(`>${label}<`), `Contoh skala tetap tampil sesudah bootstrap: ${label}`);
  }
});

test('UIX-09: landing konsisten untuk semua pengunjung — tidak ada panel versi meski sesi memuat versi terbit', async (t) => {
  const data: BootstrapData = {
    ...EMPTY_BOOTSTRAP,
    account: { id: 'u_pemilik_demo', display_name: 'Dewi Kartika', email: 'dewi@sekolah.test', role: 'creator', status: 'active', organization_id: null },
    surveys: [{
      id: 's_demo1', owner_id: 'u_pemilik_demo', profile_id: 'p_org', title: 'Umpan balik kantin', purpose: 'Evaluasi menu', object_label: 'Kantin',
      instructions: '', status: 'published', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-20T00:00:00Z', current_version_id: 'v_kantin_1',
      consent_required: 'tidak',
    }],
    versions: [
      { id: 'v_kantin_1', survey_id: 's_demo1', number: 1, status: 'published', notice_version: 'N-7', published_at: '2026-11-02T00:00:00Z', closed_at: null, question_ids: ['q_k1', 'q_k2', 'q_k3', 'q_k4'], identity_gender_enabled: false, identity_age_enabled: false },
    ],
    questions: ['q_k1', 'q_k2', 'q_k3', 'q_k4'].map((id, index) => ({
      id, version_id: 'v_kantin_1', code: `K0${index + 1}`, order: index + 1, type: 'short_text' as const, required: false, section: 'Umum',
      label: `Pertanyaan ${index + 1}`, hint: null, group_code: null, dimension_code: null, option_ids: [],
    })),
  };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data }));
  await loadBootstrap();
  const html = mainOf(render(createElement(HomePage)));
  // Desain landing baru sengaja menghapus panel data kondisional: halaman pemasaran tampil sama
  // untuk tamu maupun pengguna masuk (selain label CTA), jadi tidak ada konten yang berganti setelah bootstrap.
  assertNoDemoPanel(html, 'Sesi dengan versi terbit');
  assert.equal(count(html, /<table\b/g), 0, 'Landing tidak lagi memuat tabel riwayat versi untuk siapa pun');
});

/* ---------------- Sisa UIX-20: status bukti ---------------- */

const PUBLIC_CTX: PublicContextData = {
  kind: 'public',
  isPublicLink: true,
  state: 'active',
  canSubmit: true,
  guardianRequired: false,
  survey: { title: 'Survei Kebiasaan Membaca', purpose: 'Memahami kebiasaan membaca siswa', object_label: 'Siswa kelas 8', instructions: '' },
  version: { number: 3, notice_version: 'N-2', identity_gender_enabled: false, identity_age_enabled: false },
  consent_version: 'djM',
  questions: [],
  options: [],
  profile: {
    id: 'p_smp', organization_name: 'SMP Harapan', organization_type: 'school',
    policy_url: '/privacy', terms_url: '/terms', retention_days: 180, data_request_contact: 'tu@smpharapan.test',
    cross_border_transfer: false, notice_version: 'N-2', synthetic_placeholder: false,
  },
  notice: {
    id: 'n_smp', profile_id: 'p_smp', version: 'N-2', effective_date: '2026-11-01', purpose: 'Memahami kebiasaan membaca',
    data_categories: 'Jawaban survei', module15_usage: 'Tidak dipakai', retention_text: '180 hari', recipients: 'Guru BK',
    contact: 'tu@smpharapan.test', rights: 'Akses dan koreksi', child_data_text: 'Dengan persetujuan wali',
    cross_border_text: 'Tidak ada', synthetic_placeholder: false,
  },
  invitation: null,
};

function receipt(id: string, key: string): ReceiptData {
  return { response_id: id, survey_id: 's_baca', version_number: 3, submitted_at: '2026-11-23T03:15:00Z', status: 'submitted', idempotency_key: key };
}

test('UIX-20: bukti responden menampilkan status dengan label manusiawi, bukan enum mentah', () => {
  const stored = { receipt: receipt('r_8f2c', 'kunci-8f2c-0001'), key: 'kunci-8f2c-0001' };
  const html = render(createElement(respondent.ReceiptView, { token: 'pl_baca', ctx: PUBLIC_CTX, stored }), '/s/pl_baca/receipt');
  assert.doesNotMatch(visibleText(html), /\bsubmitted\b/, 'Status "submitted" mentah tidak boleh tampil di bukti');
  assert.match(html, /<dt[^>]*>Status<\/dt><dd[^>]*>Terkirim<\/dd>/, 'Baris Status memakai label "Terkirim"');
});

test('bukti menyebut judul versi yang dijawab; bukti lama tanpa judul memakai judul survei', () => {
  const thanks = (extra: Partial<ReceiptData>) => visibleText(render(createElement(respondent.ReceiptView, {
    token: 'pl_baca', ctx: PUBLIC_CTX, stored: { receipt: { ...receipt('r_8f2c', 'kunci-8f2c-0001'), ...extra }, key: 'kunci-8f2c-0001' },
  }), '/s/pl_baca/receipt'));
  assert.match(thanks({ survey_title: 'Judul saat dijawab' }), /mengisi\s+Judul saat dijawab/);
  assert.ok(thanks({}).includes(PUBLIC_CTX.survey.title));
});

/* ---------------- Sisa UIX-22: heading hasil di luar cakupan ---------------- */

test('UIX-22: halaman hasil untuk survei di luar cakupan memiliki tepat satu h1', () => {
  const html = render(createElement(ResultsPage, { id: 's_milik_orang_lain' }), '/creator/surveys/s_milik_orang_lain/results');
  assert.match(html, /Survei tidak ditemukan/);
  assert.equal(count(html, /<h1\b/g), 1, 'Shell dan cabang tidak ditemukan tidak boleh sama-sama merender h1');
});

/* ---------------- NEW-UX-E: pratinjau isian singkat wajib ---------------- */

const tagById = (html: string, id: string) => new RegExp(`<[a-z]+\\b[^>]*\\bid="${id}"[^>]*>`).exec(html)?.[0] ?? '';
const attr = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];

/** Placeholder, status wajib, dan nama label dari satu textarea: label[for] bila ada id, selain itu aria-label. */
function textareaSpec(html: string, tag: string) {
  const id = attr(tag, 'id');
  const label = id ? new RegExp(`<label\\b[^>]*\\bfor="${id}"[^>]*>([\\s\\S]*?)</label>`).exec(html)?.[1] : undefined;
  return {
    placeholder: attr(tag, 'placeholder') ?? null,
    required: attr(tag, 'aria-required') === 'true' || /\srequired(?:=""|\s|>)/.test(tag),
    label: label === undefined ? attr(tag, 'aria-label') ?? null : visibleText(label),
  };
}

const textareas = (html: string) => [...html.matchAll(/<textarea\b[^>]*>/g)].map(([tag]) => tag);

test('NEW-UX-E: pratinjau isian singkat wajib sama dengan formulir responden (label, placeholder, aria-required)', async (t) => {
  const owner = { id: 'u_bk_rina', display_name: 'Rina Guru BK', email: 'rina@smpharapan.test', role: 'creator' as const, status: 'active' as const, organization_id: null };
  const questions = [
    { id: 'q_saran_wajib', code: 'SR1', order: 1, required: true, label: 'Apa yang paling membantu Anda membaca di rumah?' },
    { id: 'q_catatan', code: 'CT1', order: 2, required: false, label: 'Catatan lain untuk guru' },
  ];
  const data: BootstrapData = {
    ...EMPTY_BOOTSTRAP,
    account: owner,
    surveys: [{
      id: 's_baca', owner_id: owner.id, profile_id: 'p_smp', title: 'Survei Kebiasaan Membaca', purpose: 'Memahami kebiasaan membaca',
      object_label: 'Siswa', instructions: '', status: 'draft', created_at: '2026-11-20T00:00:00Z', updated_at: '2026-11-21T00:00:00Z', current_version_id: null,
      consent_required: 'tidak',
    }],
    versions: [{ id: 'v_baca_draf', survey_id: 's_baca', number: 1, status: 'draft', notice_version: 'N-2', published_at: null, closed_at: null, question_ids: questions.map((q) => q.id), identity_gender_enabled: false, identity_age_enabled: false }],
    questions: questions.map((q) => ({
      ...q, version_id: 'v_baca_draf', type: 'short_text' as const, section: 'Kebiasaan', hint: null, group_code: null, dimension_code: null, option_ids: [],
    })),
  };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data }));
  await loadBootstrap();
  const preview = render(createElement(PreviewCanvas, { draft: loadDraft('s_baca'), surveyId: 's_baca', initialStep: 'form' }), '/creator/surveys/s_baca/susun');
  const [requiredTag, optionalTag] = textareas(preview);
  assert.ok(requiredTag && optionalTag, `Pratinjau harus merender dua textarea: ${textareas(preview).join(' ')}`);

  const respondentHtml = (required: boolean) => render(createElement(respondent.QuestionField, {
    q: { ...data.questions[required ? 0 : 1]!, type: 'short_text' },
    token: 'pl_baca', value: { optionId: null, text: '' }, setOption: () => {}, setText: () => {}, highlightEmpty: false, options: [],
  }), '/s/pl_baca/form');
  const formRequired = respondentHtml(true);
  const formOptional = respondentHtml(false);

  const previewRequired = textareaSpec(preview, requiredTag);
  assert.equal(previewRequired.required, true, 'Textarea pratinjau untuk pertanyaan wajib harus aria-required="true"');
  assert.doesNotMatch(previewRequired.placeholder ?? '', /opsional/i, 'Placeholder pertanyaan wajib tidak boleh menyebut opsional');
  assert.deepEqual(previewRequired, textareaSpec(formRequired, textareas(formRequired)[0]!), 'Pratinjau wajib harus sama dengan formulir responden');
  assert.deepEqual(textareaSpec(preview, optionalTag), textareaSpec(formOptional, textareas(formOptional)[0]!), 'Pratinjau opsional harus sama dengan formulir responden');

  const requiredBlock = /<fieldset\b[\s\S]*?<\/fieldset>/.exec(preview)?.[0] ?? '';
  assert.match(requiredBlock, /\(wajib\)/, 'Legend pertanyaan wajib di pratinjau menyebut wajib untuk pembaca layar');
  assert.doesNotMatch(visibleText(requiredBlock), /Opsional/, 'Pertanyaan wajib di pratinjau tidak berlabel opsional');
});

/* ---------------- Sisa SEC-07/BF-08: alur ditinggalkan sebelum bukti ---------------- */

const TOKEN = 'pl_baca';

function consent(id: string, guardian = false): ConsentPayload {
  return {
    consent_id: id, respondent_click: true, basis: guardian ? 'Persetujuan wali' : 'Persetujuan diri', notice_version: 'N-2',
    guardian_evidence_status: guardian ? 'self_attested' : 'not_required', guardian_evidence_ref: guardian ? 'Surat izin 14/XI/2026' : null,
  };
}

test('Pilihan tunggal memakai opsi radio, dan teks lama tetap dianggap belum dijawab', () => {
  const token = 'pl_pilihan';
  const question: PublicContextData['questions'][number] = {
    id: 'q_pilihan', code: 'Q02', order: 1, type: 'single_choice', required: true, section: 'Umum',
    label: 'Pilih jawaban', hint: null, group_code: null, dimension_code: null, option_ids: ['opt_pilihan', 'opt_lain'],
  };
  const options: PublicContextData['options'] = [
    { id: 'opt_pilihan', question_id: question.id, order: 1, label: 'Pilihan pertama', value: 1 },
    { id: 'opt_lain', question_id: question.id, order: 2, label: 'Pilihan kedua', value: 2 },
  ];
  const ctx = { ...PUBLIC_CTX, questions: [question], options };
  const initialConsent = consent('c_pilihan');
  const renderPage = (Page: typeof respondent.FormPage | typeof respondent.ReviewPage, path: 'form' | 'review') =>
    render(createElement(Page, { token, initialContext: ctx, initialConsent }), `/s/${token}/${path}`);
  const legacyAnswer = { optionId: null, text: 'teks dari formulir lama' };
  sessionStorage.setItem(`svara.draft.${token}.3`, JSON.stringify({ Q02: legacyAnswer }));
  storage.markFlowEntry(token);
  storage.writeRespondentIdentity(token, { name: 'Peserta Uji', email: 'pilihan@example.test', gender: '', age: '' });

  const form = renderPage(respondent.FormPage, 'form');
  assert.equal(count(form, /<input[^>]*type="radio"/g), 2);
  assert.doesNotMatch(form, /<textarea/);
  assert.match(visibleText(form), /0 dari 1 terjawab/);
  assert.match(visibleText(form), /Jawab 1 pertanyaan wajib/);

  const review = renderPage(respondent.ReviewPage, 'review');
  assert.match(visibleText(review), /Wajib diisi/);
  assert.doesNotMatch(review, /teks dari formulir lama/);
  assert.match(review, /<button[^>]*disabled[^>]*>Kirim jawaban/);
  assert.equal(respondent.resolveRespondentAnswer(question, legacyAnswer, options).answer, null);

  const selected = { optionId: 'opt_pilihan', text: legacyAnswer.text };
  sessionStorage.setItem(`svara.draft.${token}.3`, JSON.stringify({ Q02: selected }));
  const ready = renderPage(respondent.ReviewPage, 'review');
  assert.match(visibleText(ready), /1 dari 1 terjawab/);
  assert.match(visibleText(ready), /Jawaban Anda Pilihan pertama/);
  assert.match(ready, /<button(?![^>]*disabled=)[^>]*>Kirim jawaban/);
  assert.deepEqual(respondent.resolveRespondentAnswer(question, selected, options).answer, {
    question_code: 'Q02', option_id: 'opt_pilihan',
  });

  const legacyNumeric = { optionId: null, text: '2' };
  assert.equal(respondent.resolveRespondentAnswer(question, legacyNumeric, options).answer, null);
  assert.deepEqual(respondent.resolveRespondentAnswer(question, legacyNumeric, options, true).answer, {
    question_code: 'Q02', option_id: 'opt_lain',
  });
  assert.deepEqual(respondent.resolveRespondentAnswer({ ...question, type: 'short_text' }, legacyAnswer, options).answer, {
    question_code: 'Q02', text: legacyAnswer.text,
  });
});

test('SKALA-01: jawaban skala hanya ikut ke versi baru bila skor pilihannya sama', () => {
  const question = { id: 'q_v2', code: 'SK1', type: 'likert' } as Parameters<typeof respondent.resolveRespondentAnswer>[0];
  const answered = { optionId: 'opt_v1', text: '', questionType: 'likert', optionLabel: 'Setuju', optionValue: 4 };
  const latest = (value: number) => [{ id: 'opt_v2', question_id: 'q_v2', label: 'Setuju', value }] as Parameters<typeof respondent.resolveRespondentAnswer>[2];
  assert.deepEqual(respondent.resolveRespondentAnswer(question, answered, latest(4)).answer, { question_code: 'SK1', option_id: 'opt_v2' });
  assert.equal(respondent.resolveRespondentAnswer(question, answered, latest(2)).answer, null, 'skor berubah: responden memilih lagi');
});

function DraftProbe({ token, version }: { token: string; version: number }) {
  const { draft } = storage.useDraft(token, version, ['SK1', 'SR1']);
  return createElement('output', null, `${draft.SK1?.optionId ?? ''}|${draft.SR1?.text ?? ''}`);
}

const formDraft = (token: string, version = 3) =>
  renderToStaticMarkup(createElement(DraftProbe, { token, version })).replace(/<\/?output>/g, '');

/** Responden A menyetujui, mengisi teks bebas, mencoba kirim (gagal jaringan), lalu meninggalkan tab tanpa bukti. */
function abandonByA(): string {
  storage.writeConsent(TOKEN, consent('c_responden_a'));
  sessionStorage.setItem(`svara.draft.${TOKEN}.3`, JSON.stringify({
    SK1: { optionId: 'opt_sering', text: '' },
    SR1: { optionId: null, text: 'Ibu saya membacakan buku tiap malam di Jl. Kenanga 12' },
  }));
  return storage.submissionKey(TOKEN, 3, false)!;
}

test('SEC-07/BF-08: alur ditinggalkan sebelum bukti — persetujuan baru di pengantar tidak mewarisi draf, teks bebas, atau kunci kirim A', () => {
  const keyA = abandonByA();
  assert.equal(formDraft(TOKEN), 'opt_sering|Ibu saya membacakan buku tiap malam di Jl. Kenanga 12');

  // Responden B membuka pengantar di tab yang sama lalu mencatat persetujuannya sendiri.
  storage.writeConsent(TOKEN, consent('c_responden_b'));

  assert.equal(storage.readConsent(TOKEN)?.consent_id, 'c_responden_b');
  assert.equal(formDraft(TOKEN), '|', 'Formulir B tidak boleh memuat pilihan dan teks bebas responden A');
  const keyB = storage.submissionKey(TOKEN, 3, false);
  assert.ok(keyB && keyB !== keyA, 'Kiriman B tidak boleh memakai kunci kirim responden A');
});

test('SEC-07/BF-08: retry identik sebelum bukti tetap memakai kunci yang sama', () => {
  storage.writeConsent(TOKEN, consent('c_responden_a'));
  const key = storage.submissionKey(TOKEN, 3, false);
  assert.ok(key);
  assert.equal(storage.submissionKey(TOKEN, 3, false), key, 'Kirim ulang dari halaman tinjau memakai kunci yang sama');
  assert.equal(storage.submissionKey(TOKEN, 3, true), key, 'Retry-only memakai kunci yang sama');
});

test('A11Y: rincian pemberitahuan yang tertutup tidak berada di DOM atau accessibility tree', () => {
  const html = render(createElement(respondent.IntroView, { token: TOKEN, ctx: PUBLIC_CTX, attempt: 'none', onChoose: () => {}, reload: () => {} }), `/s/${TOKEN}`);
  assert.match(html, /Lihat rincian penggunaan data/);
  assert.doesNotMatch(html, /id="survey-notice-details"/, 'Panel rincian tidak boleh dirender saat accordion tertutup');
  assert.doesNotMatch(html, /aria-controls="survey-notice-details"/, 'Trigger tidak boleh menunjuk panel yang belum ada');
});

test('SEC-07/BF-08: pengantar menawarkan pilihan eksplisit dan tidak menampilkan formulir persetujuan sebelum responden memilih', () => {
  abandonByA();
  assert.equal(storage.hasUnsentAttempt(TOKEN), true, 'Persetujuan, draf, dan kunci A terdeteksi sebagai isian belum terkirim');
  assert.equal(storage.hasUnsentAttempt('pl_lain'), false, 'Token lain tidak terdampak');

  const html = render(createElement(respondent.IntroView, { token: TOKEN, ctx: PUBLIC_CTX, attempt: 'unsent', onChoose: () => {}, reload: () => {} }), `/s/${TOKEN}`);
  assert.match(html, /<button[^>]*>Lanjutkan isian sebelumnya<\/button>/);
  assert.match(html, /<button[^>]*>Mulai sebagai responden baru<\/button>/);
  assert.doesNotMatch(html, /id="consent-utama"/, 'Persetujuan baru tidak dapat dicatat sebelum responden memilih');
  assert.doesNotMatch(html, /Lanjut ke formulir/);
  assert.doesNotMatch(html, /Kenanga|opt_sering/, 'Isi draf A tidak ditampilkan di pengantar');
  assert.match(html, /Memahami kebiasaan membaca/, 'Pemberitahuan tetap dapat dibaca sebelum memilih');

  const fresh = render(createElement(respondent.IntroView, { token: TOKEN, ctx: PUBLIC_CTX, attempt: 'none', onChoose: () => {}, reload: () => {} }), `/s/${TOKEN}`);
  assert.doesNotMatch(fresh, /Lanjutkan isian sebelumnya/, 'Tanpa isian tertinggal, pengantar langsung menampilkan persetujuan');
  assert.match(fresh, /<input[^>]*id="consent-utama"/);
  assert.doesNotMatch(/<input[^>]*id="consent-utama"[^>]*>/.exec(fresh)?.[0] ?? '', /\schecked=""/, 'Persetujuan dimulai belum dicentang');
});

/** Cari elemen dengan onClick dan teks tertentu di pohon elemen tanpa merender komponen anaknya. */
function findClickable(node: ReactNode, label: string): { onClick: () => void } | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findClickable(child, label);
      if (found) return found;
    }
    return undefined;
  }
  if (!isValidElement<{ children?: ReactNode; onClick?: () => void }>(node)) return undefined;
  if (node.props.onClick && node.props.children === label) return { onClick: node.props.onClick };
  return findClickable(node.props.children, label);
}

function findByType<P>(node: ReactNode, type: ElementType): { props: P } | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findByType<P>(child, type);
      if (found) return found;
    }
    return undefined;
  }
  if (!isValidElement<{ children?: ReactNode }>(node)) return undefined;
  if (node.type === type) return { props: node.props as P };
  return findByType<P>(node.props.children, type);
}

test('SEC-07/BF-08: "Mulai sebagai responden baru" menghapus persetujuan, draf, dan kunci token itu saja setelah dikonfirmasi', () => {
  const keyA = abandonByA();
  storage.writeConsent('pl_lain', consent('c_lain'));
  const keyOther = storage.submissionKey('pl_lain', 1, false);
  const choices: string[] = [];
  const tree = respondent.UnsentAttemptChoiceView({
    confirming: false,
    onResume: () => { choices.push('resume'); },
    onRequestRestart: () => {},
    onCancelRestart: () => {},
    onConfirmRestart: () => {
      storage.discardAttempt(TOKEN);
      choices.push('restart');
    },
  });

  findClickable(tree, 'Mulai sebagai responden baru')!.onClick();
  assert.deepEqual(choices, [], 'Klik pertama hanya meminta konfirmasi, isian belum dihapus');
  assert.equal(storage.readConsent(TOKEN)?.consent_id, 'c_responden_a');
  findByType<{ onConfirm: () => void }>(tree, ConfirmDialog)!.props.onConfirm();
  assert.deepEqual(choices, ['restart']);
  assert.equal(storage.readConsent(TOKEN), null, 'Persetujuan A dihapus');
  assert.equal(formDraft(TOKEN), '|', 'Draf A dihapus');
  assert.equal(storage.submissionKey(TOKEN, 3, true), null, 'Kunci kirim A dihapus');
  assert.notEqual(storage.submissionKey(TOKEN, 3, false), keyA);
  assert.equal(storage.hasUnsentAttempt(TOKEN), true, 'Kunci baru yang baru dibuat termasuk isian belum terkirim');
  assert.equal(storage.readConsent('pl_lain')?.consent_id, 'c_lain', 'Token lain tidak tersentuh');
  assert.equal(storage.submissionKey('pl_lain', 1, true), keyOther);
});

test('SEC-07/BF-08: "Lanjutkan isian sebelumnya" mempertahankan draf dan kunci sehingga retry identik memakai kunci yang sama', () => {
  const keyA = abandonByA();
  const choices: string[] = [];
  const tree = respondent.UnsentAttemptChoiceView({
    confirming: false,
    onResume: () => { choices.push('resume'); },
    onRequestRestart: () => {},
    onCancelRestart: () => {},
    onConfirmRestart: () => {},
  });
  findClickable(tree, 'Lanjutkan isian sebelumnya')!.onClick();
  assert.deepEqual(choices, ['resume']);

  // Orang yang sama menyetujui ulang pemberitahuan dari pengantar sebagai kelanjutan isiannya.
  storage.writeConsent(TOKEN, consent('c_responden_a_ulang'), { resume: true });
  assert.equal(formDraft(TOKEN), 'opt_sering|Ibu saya membacakan buku tiap malam di Jl. Kenanga 12');
  assert.equal(storage.submissionKey(TOKEN, 3, false), keyA, 'Retry identik sebelum bukti memakai kunci yang sama');
});

test('SEC-07/BF-08: kirim sukses tetap menghapus isian token itu sehingga pengantar berikutnya tidak menawarkan lanjutan', () => {
  const keyA = abandonByA();
  storage.completeSubmission(TOKEN, receipt('r_a', keyA), keyA);
  assert.equal(storage.hasUnsentAttempt(TOKEN), false);
  assert.equal(storage.readReceipt(TOKEN)?.receipt.response_id, 'r_a');
});

/* ---------------- Sisa UIX-04 + NR-06: salinan wali jujur ---------------- */

const GUARDIAN_CLAIMS = /verifikasi wali|kode verifikasi|bukti wali sah|bukti yang sah|atau dicabut|bukti verifikasi/i;

test('UIX-04/NR-06: landing tidak mengklaim bukti wali diverifikasi atau sah', () => {
  const text = visibleText(LANDING_SSR);
  assert.doesNotMatch(text, GUARDIAN_CLAIMS);
});

test('UIX-04/NR-06: salinan wali di pengantar tidak menyiratkan verifikasi atau pencabutan yang tidak ada', () => {
  const source = readFileSync(new URL('../../src/screens/Respondent.tsx', import.meta.url), 'utf8');
  const offending = source.split('\n').filter((line) => GUARDIAN_CLAIMS.test(line));
  assert.deepEqual(offending, [], 'Salinan pengantar wali tidak boleh menyebut verifikasi, kode verifikasi, bukti sah, atau pencabutan');
});

test('UIX-04/NR-06: pengantar mode wali meminta unggahan dan tidak mengklaim verifikasi', () => {
  const ctx: PublicContextData = { ...PUBLIC_CTX, guardianRequired: true };
  const html = render(createElement(respondent.IntroView, { token: TOKEN, ctx, attempt: 'none', onChoose: () => {}, reload: () => {} }), `/s/${TOKEN}`);
  const text = visibleText(html);
  assert.doesNotMatch(text, GUARDIAN_CLAIMS);
  assert.doesNotMatch(text, /dicabut/i, 'Tidak ada jalur pencabutan bukti wali');
  assert.match(text, /tidak memeriksa keasliannya/, 'Salinan menyatakan aplikasi tidak memverifikasi bukti wali');
  assert.match(text, /meninjau berkas setelah persetujuan dicatat/, 'Peninjauan pengelola dinyatakan sesudah pencatatan');
  assert.match(text, /maksimal 5 MB/i, 'Batas ukuran terlihat sebelum mengunggah');
  const file = tagById(html, 'guardian-file');
  const accept = attr(file, 'accept') ?? '';
  for (const mime of ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']) {
    assert.ok(accept.includes(mime), `accept harus memuat ${mime}`);
  }
  const placeholder = attr(tagById(html, 'guardian-ref'), 'placeholder') ?? '';
  assert.doesNotMatch(placeholder, /verifikasi|pengelola/i, `Placeholder tidak menyebut kode verifikasi: ${placeholder}`);
  assert.match(text, /Catatan tambahan \(opsional\)/, 'Teks bebas disebut catatan tambahan, bukan bukti');
});

test('UIX-04/NR-06: kebijakan privasi tidak mewajibkan "bukti verifikasi" yang tidak ada', () => {
  const text = visibleText(mainOf(render(createElement(PrivacyPage), '/privacy')));
  assert.doesNotMatch(text, GUARDIAN_CLAIMS, 'Entri persetujuan dengan bukti tidak boleh mengklaim verifikasi');
  assert.match(
    text,
    /Persetujuan dengan bukti pendukung.*tidak diverifikasi aplikasi/,
    'Entri persetujuan menyatakan referensi dan berkas dicatat apa adanya',
  );
  // Notice generik: tidak menyebut umur atau wali responden.
  assert.doesNotMatch(text, /kategori usia|responden anak|orang tua/i);
});

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Daftar isi legal harus menjadi cermin struktur section yang benar-benar dirender, bukan daftar hardcoded terpisah. */
function assertLegalTocMirrorsSections(html: string, title: string, expectedSections: number): void {
  const nav = new RegExp(`<nav\\b[^>]*aria-label="Daftar isi ${escapeRegExp(title)}"[\\s\\S]*?</nav>`).exec(html)?.[0];
  assert.ok(nav, `Daftar isi ${title} harus dirender`);
  const tocIds = [...nav.matchAll(/href="#([^"]+)"/g)].map(([, id]) => id!);
  const sectionIds = [...html.matchAll(/data-legal-section="([^"]+)"/g)].map(([, id]) => id!);
  assert.equal(tocIds.length, expectedSections, `Daftar isi ${title} harus memuat ${expectedSections} section`);
  assert.deepEqual(tocIds, sectionIds, `Setiap item daftar isi ${title} harus menunjuk section yang dirender, dengan urutan yang sama`);
  assert.equal(new Set(tocIds).size, tocIds.length, 'Anchor daftar isi tidak boleh duplikat');
  for (const id of tocIds) {
    assert.match(html, new RegExp(`<h2\\b[^>]*\\bid="${escapeRegExp(id)}"`), `Section ${id} harus memiliki heading ber-id anchor`);
  }
}

test('LEGAL-UI-01: hero dan daftar isi privasi/ketentuan menaut ke semua anchor section yang dirender', () => {
  const pages: Array<[ElementType, string, string, number]> = [
    [PrivacyPage, '/privacy', 'Kebijakan privasi', 8],
    [TermsPage, '/terms', 'Ketentuan layanan', 6],
  ];
  for (const [Page, pathname, title, expectedSections] of pages) {
    const html = render(createElement(Page), pathname);
    assert.match(html, /Dokumen hukum/, `${title} harus memakai pill dokumen hukum`);
    assert.equal(count(html, /<h1\b/g), 1, `${title} publik harus memiliki tepat satu h1`);
    const h1 = new RegExp(`<h1\\b[^>]*>${escapeRegExp(title)}</h1>`).exec(html)?.[0];
    assert.ok(h1, `${title} harus merender hero h1`);
    assert.match(h1, /text-\[clamp\(1\.85rem,3\.8vw,3rem\)\]/, `${title} harus memakai skala hero clamp seperti halaman integrasi`);
    assertLegalTocMirrorsSections(html, title, expectedSections);
  }
});

test('LEGAL-UI-02: item daftar isi aktif memakai aria-current="location" tepat satu dan TOC sticky hanya di desktop', () => {
  const entries = [
    { id: 'privacy-identitas-dan-kontak', label: 'Identitas dan kontak' },
    { id: 'privacy-retensi', label: 'Retensi' },
    { id: 'privacy-penerima', label: 'Penerima' },
  ];
  const html = render(createElement(LegalTocNav, {
    entries,
    activeId: 'privacy-retensi',
    ariaLabel: 'Daftar isi Kebijakan privasi',
  }));
  const nav = /<nav\b[\s\S]*?<\/nav>/.exec(html)?.[0] ?? '';
  assert.ok(nav, 'TOC harus merender landmark nav');
  assert.match(nav, /\bhidden\b/, 'TOC penuh disembunyikan pada container sempit/mobile');
  assert.match(nav, /@4xl\/legal:block/, 'TOC tampil saat container desktop memuat kolomnya');
  assert.match(nav, /@4xl\/legal:sticky/, 'TOC desktop harus sticky');
  assert.match(nav, /@4xl\/legal:top-28/, 'TOC sticky harus turun dari chrome atas');

  const links = [...nav.matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/g)].map(([link]) => link);
  assert.equal(links.length, entries.length, 'Semua entri TOC harus menjadi tautan anchor');
  const current = links.filter((link) => /\baria-current="location"/.test(link));
  assert.equal(current.length, 1, 'Tepat satu item TOC yang membawa aria-current="location"');
  assert.match(current[0]!, /href="#privacy-retensi"/);
  assert.match(current[0]!, />Retensi<\/a>$/);
  assert.ok(
    links.filter((link) => !/\baria-current=/.test(link)).length === entries.length - 1,
    'Item yang tidak aktif tidak boleh membawa aria-current',
  );
});


test('UPD-CLIENT-01: survey_updated memuat konteks terbaru, menandai formulir, dan membawa draf versi lama', async (t) => {
  const token = 'pl_updated_flow';
  storage.writeConsent(token, { ...consent('c_updated'), consent_version: 'djM' } as ConsentPayload);
  sessionStorage.setItem(`svara.draft.${token}.3`, JSON.stringify({
    SK1: { optionId: 'opt_sering', text: '', questionType: 'single_choice', optionLabel: 'Sering', optionValue: 1 },
    SR1: { optionId: null, text: 'Jawaban yang masih valid', questionType: 'short_text' },
  }));
  const latest: PublicContextData = { ...PUBLIC_CTX, version: { ...PUBLIC_CTX.version, number: 4 }, consent_version: 'djQ' };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: latest }));
  const target = await respondent.prepareUpdatedSurveyRedirect(token, new ApiError(409, { code: 'survey_updated', error: 'Survei baru saja diperbarui.' }));
  assert.equal(target, 'form');
  assert.equal(storage.consumeSurveyUpdated(token), true, 'penanda peringatan terbaca sekali');
  assert.equal(storage.consumeSurveyUpdated(token), false, 'penanda tidak berulang');
  assert.equal(storage.readConsent(token)?.consent_version, 'djQ', 'versi consent lokal mengikuti konteks terbaru');
  assert.equal(formDraft(token, 4), 'opt_sering|Jawaban yang masih valid', 'draf dibawa dari versi lama menurut kode pertanyaan');
});

test('UPD-CLIENT-02: consent_renewal_required mengarah ke pengantar tanpa membuang draf', async () => {
  const token = 'pl_renewal_flow';
  storage.writeConsent(token, consent('c_renewal_basi'));
  sessionStorage.setItem(`svara.draft.${token}.3`, JSON.stringify({
    SK1: { optionId: 'opt_sering', text: '' },
    SR1: { optionId: null, text: 'Tetap tersimpan' },
  }));
  const target = await respondent.prepareUpdatedSurveyRedirect(token, new ApiError(409, { code: 'consent_renewal_required', error: 'Persetujuan perlu diperbarui.' }));
  assert.equal(target, 'intro');
  assert.equal(storage.attemptGateNeeded(token), false, 'pengalihan otomatis ke pengantar tidak boleh berhenti di layar isian sebelumnya');
  assert.equal(storage.readConsent(token), null, 'consent lintas versi yang ditolak tidak akan berlaku lagi dan harus dibuang');
  const resume = storage.consumeConsentRenewal(token);
  assert.equal(resume, true, 'penanda pembaruan persetujuan terbaca sekali');
  storage.writeConsent(token, consent('c_renewed'), { resume });
  assert.equal(formDraft(token), 'opt_sering|Tetap tersimpan', 'draf tetap utuh setelah persetujuan baru dicatat dan responden kembali ke formulir');
});

/** Consent + draft + kunci kirim utuh milik satu token, persis isian yang ditinggalkan sebelum bukti. */
function staleAttempt(token: string): string {
  storage.writeConsent(token, consent('c_basi'));
  sessionStorage.setItem(`svara.draft.${token}.3`, JSON.stringify({
    SK1: { optionId: 'opt_sering', text: '' },
    SR1: { optionId: null, text: 'Jawaban yang harus bertahan' },
  }));
  return storage.submissionKey(token, 3, false)!;
}

test('UPD-CLIENT-04: setiap kode penolakan persetujuan membuang consent basi tanpa menyentuh draft dan kunci kirim', () => {
  const token = 'pl_stale_consent';
  const rejected = [
    'consent_required', 'consent_context_mismatch', 'consent_already_used',
    'consent_expired', 'guardian_evidence_required', 'consent_renewal_required',
  ];
  for (const code of rejected) {
    const keyA = staleAttempt(token);
    const status = code === 'consent_required' ? 403 : 409;
    assert.equal(respondent.discardRejectedConsent(token, new ApiError(status, { code, error: 'ditolak' })), true, `${code} harus dikenali sebagai penolakan persetujuan`);
    assert.equal(storage.readConsent(token), null, `${code}: consent basi dibuang agar pengantar tidak lagi jalan pintas ke formulir`);
    assert.equal(formDraft(token), 'opt_sering|Jawaban yang harus bertahan', `${code}: draft jawaban tidak ikut dibuang`);
    assert.equal(storage.submissionKey(token, 3, true), keyA, `${code}: kunci kirim tetap sama agar retry identik tidak membuat respons kedua`);
    assert.equal(storage.hasUnsentAttempt(token), true, `${code}: isian masih terdeteksi sehingga pengantar menawarkan lanjutan`);
    storage.discardAttempt(token);
  }
});

test('UPD-CLIENT-05: galat sementara dan survey_updated tidak membuang consent yang masih berlaku', () => {
  const token = 'pl_valid_consent';
  for (const error of [
    new ApiError(500, { code: 'server_error', error: 'gangguan' }),
    new ApiError(0, { code: 'network', error: 'fetch failed' }),
    new ApiError(429, { code: 'rate_limited', error: 'terlalu banyak' }),
    new ApiError(409, { code: 'survey_updated', error: 'Survei baru saja diperbarui.' }),
    new Error('gangguan non-API'),
  ]) {
    staleAttempt(token);
    assert.equal(respondent.discardRejectedConsent(token, error), false, `${error.message} bukan penolakan persetujuan`);
    assert.equal(storage.readConsent(token)?.consent_id, 'c_basi', 'consent tidak boleh dibuang untuk galat yang masih bisa berhasil saat dicoba ulang');
    storage.discardAttempt(token);
  }
});

test('UPD-CLIENT-06: setelah consent basi dibuang, pengantar menampilkan ulang persetujuan dan draft bertahan sampai persetujuan baru', () => {
  const token = 'pl_stale_flow';
  const keyA = staleAttempt(token);

  // Sebelum penolakan: consent ada sehingga "Lanjutkan isian sebelumnya" berjalan pintas langsung ke formulir.
  assert.notEqual(storage.readConsent(token), null, 'kondisi awal loop: consent lokal dianggap sah oleh pengantar');

  // Server menolak consent saat formulir dimuat (mis. kedaluwarsa 24 jam) — muatan ulang menandai consent basi.
  assert.equal(respondent.discardRejectedConsent(token, new ApiError(409, { code: 'consent_expired', error: 'Persetujuan kedaluwarsa.' })), true);

  // Kembali ke pengantar: isian tetap digerbangi, tetapi tanpa consent tidak ada lagi jalan pintas ke formulir —
  // kondisi persis yang dibaca handler "Lanjutkan isian sebelumnya" sebelum memutuskan arah.
  assert.equal(storage.hasUnsentAttempt(token), true, 'draft yang bertahan membuat pengantar tetap menawarkan pilihan');
  assert.equal(storage.readConsent(token), null, 'tanpa consent, pilihan lanjutkan jatuh ke persetujuan ulang, bukan ke formulir yang menolaknya lagi');

  const gated = render(createElement(respondent.IntroView, { token, ctx: PUBLIC_CTX, attempt: 'unsent', onChoose: () => {}, reload: () => {} }), `/s/${token}`);
  assert.match(gated, /<button[^>]*>Lanjutkan isian sebelumnya<\/button>/, 'kartu pilihan tetap tampil karena draft masih ada');
  assert.doesNotMatch(gated, /id="consent-utama"/, 'persetujuan belum tampil sebelum responden memilih');

  // Setelah memilih lanjutkan, pengantar menampilkan persetujuan sungguhan (bukan jalan pintas).
  const consentUi = render(createElement(respondent.IntroView, { token, ctx: PUBLIC_CTX, attempt: 'resumed', onChoose: () => {}, reload: () => {} }), `/s/${token}`);
  assert.match(consentUi, /<input[^>]*id="consent-utama"/, 'persetujuan ulang tampil kembali di pengantar');

  // Persetujuan baru dicatat sebagai kelanjutan isian: draft dan kunci kirim tetap utuh.
  storage.writeConsent(token, consent('c_baru'), { resume: true });
  assert.equal(formDraft(token), 'opt_sering|Jawaban yang harus bertahan', 'draft jawaban selamat dari pembaruan persetujuan');
  assert.equal(storage.submissionKey(token, 3, true), keyA, 'kunci kirim lama tetap dipakai sehingga retry tidak menduplikat respons');
});

test('UPD-CLIENT-07: consent tanpa jawaban yang ditolak membuat pengantar langsung menampilkan persetujuan', () => {
  const token = 'pl_consent_only';
  storage.writeConsent(token, consent('c_tanpa_draft'));
  assert.equal(respondent.discardRejectedConsent(token, new ApiError(409, { code: 'guardian_evidence_required', error: 'bukti wajib' })), true);
  assert.equal(storage.hasUnsentAttempt(token), false, 'tanpa draft maupun kunci, tidak ada isian untuk digerbangi');

  const html = render(createElement(respondent.IntroView, { token, ctx: PUBLIC_CTX, attempt: 'none', onChoose: () => {}, reload: () => {} }), `/s/${token}`);
  assert.match(html, /<input[^>]*id="consent-utama"/, 'pengantar langsung menampilkan persetujuan');
  assert.doesNotMatch(html, /Lanjutkan isian sebelumnya/, 'tidak ada kartu pilihan karena memang tidak ada isian tersimpan');
});

test('A11Y: urutan DOM baris aksi mengikuti urutan visual mobile sehingga fokus keyboard tidak terbalik dari tampilan', () => {
  const before = (html: string, first: string, second: string, context: string) => {
    const a = html.indexOf(first);
    const b = html.indexOf(second);
    assert.ok(a !== -1 && b !== -1, `${context}: "${first}" dan "${second}" harus dirender`);
    assert.ok(a < b, `${context}: "${first}" harus mendahului "${second}" di DOM agar urutan fokus sama dengan urutan visual`);
  };

  // Gerbang isian tertinggal: aksi utama lanjutkan berada di atas pada mobile, jadi harus pertama di DOM.
  const gate = render(createElement(respondent.UnsentAttemptChoiceView, {
    confirming: false, onResume: () => {}, onRequestRestart: () => {}, onCancelRestart: () => {}, onConfirmRestart: () => {},
  }), '/s/tok_gate');
  before(gate, 'Lanjutkan isian sebelumnya', 'Mulai sebagai responden baru', 'gerbang isian tertinggal');

  // Navigasi formulir: Tinjau jawaban paling atas di mobile, lalu Periksa, lalu tautan kembali di bawah.
  const token = 'pl_focus_order';
  const question: PublicContextData['questions'][number] = {
    id: 'q_fo', code: 'QFO', order: 1, type: 'single_choice', required: true, section: 'Umum',
    label: 'Pilih satu', hint: null, group_code: null, dimension_code: null, option_ids: ['opt_fo'],
  };
  const ctx = {
    ...PUBLIC_CTX,
    questions: [question],
    options: [{ id: 'opt_fo', question_id: question.id, order: 1, label: 'Ya', value: 1 }] as PublicContextData['options'],
  };
  storage.markFlowEntry(token);
  const form = render(createElement(respondent.FormPage, { token, initialContext: ctx, initialConsent: consent('c_fo') }), `/s/${token}/form`);
  const nav = /<nav[^>]*aria-label="Navigasi formulir"[^>]*>[\s\S]*?<\/nav>/.exec(form)?.[0] ?? '';
  assert.ok(nav, 'landmark navigasi formulir harus dirender');
  before(nav, 'Tinjau jawaban', 'Periksa kelengkapan', 'navigasi formulir');
  before(nav, 'Periksa kelengkapan', 'Kembali ke pengantar', 'navigasi formulir');

  // Aksi tinjau: Kirim jawaban di atas pada mobile, jadi harus mendahului Perbaiki jawaban di DOM.
  const review = render(createElement(respondent.ReviewPage, { token, initialContext: ctx, initialConsent: consent('c_fo') }), `/s/${token}/review`);
  before(review, 'Kirim jawaban', 'Perbaiki jawaban', 'aksi tinjau');
});

test('UPD-CLIENT-03: survey_updated dari tinjau langsung ke formulir, jawaban terpetakan, dan penanda selektif', async (t) => {
  const token = 'pl_update_selective';
  const question = (id: string, code: string, order: number, label: string): PublicContextData['questions'][number] => ({
    id, code, order, type: 'single_choice', required: true, section: 'Umum', label,
    hint: null, group_code: null, dimension_code: null, option_ids: [],
  });
  const q1 = question('q1_v2', 'Q01', 1, 'Apakah materi jelas? (diperbarui)');
  const q2 = question('q2_v2', 'Q02', 2, 'Pilih hari favorit');
  const q3 = question('q3_v2', 'Q03', 3, 'Pilih kelompok');
  const options: PublicContextData['options'] = [
    { id: 'q1v2_ya', question_id: q1.id, order: 1, label: 'Ya', value: 1 },
    { id: 'q1v2_tidak', question_id: q1.id, order: 2, label: 'Tidak', value: 0 },
    { id: 'q2v2_senin', question_id: q2.id, order: 1, label: 'Senin', value: 1 },
    { id: 'q2v2_selasa', question_id: q2.id, order: 2, label: 'Selasa', value: 2 },
    { id: 'q3v2_a', question_id: q3.id, order: 1, label: 'A', value: 1 },
    { id: 'q3v2_b', question_id: q3.id, order: 2, label: 'B', value: 2 },
  ];
  const latest: PublicContextData = {
    ...PUBLIC_CTX,
    version: { ...PUBLIC_CTX.version, number: 2 },
    consent_version: 'djJ',
    questions: [q1, q2, q3],
    options,
  };
  const storedConsent = { ...consent('c_update_selective'), consent_version: 'djE' } as ConsentPayload;
  storage.writeConsent(token, storedConsent);
  sessionStorage.setItem(`svara.draft.${token}.1`, JSON.stringify({
    Q01: { optionId: 'q1v1_ya', text: '', questionType: 'single_choice', optionLabel: 'Ya', optionValue: 1 },
    Q02: { optionId: 'q2v1_senin', text: '', questionType: 'single_choice', optionLabel: 'Senin', optionValue: 1 },
  }));
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: latest }));
  const target = await respondent.prepareUpdatedSurveyRedirect(token, new ApiError(409, {
    code: 'survey_updated',
    error: 'Survei baru saja diperbarui.',
    details: { latest_version_number: 2, changed_question_codes: ['Q01'], new_question_codes: ['Q03'] },
  }));
  assert.equal(target, 'form');
  assert.equal(storage.attemptGateNeeded(token), false, 'alih otomatis karena pembaruan survei tidak boleh berhenti di layar isian sebelumnya');

  const html = render(createElement(respondent.FormPage, { token, initialContext: latest, initialConsent: storedConsent }), `/s/${token}/form`);
  assert.match(html, /role="alert"[^>]*>Survei baru saja diperbarui\. Mohon periksa ulang jawaban Anda\./);
  assert.match(html, new RegExp(`id="${token}-q1_v2-q1v2_ya"[^>]*checked`), 'Q01 Ya harus tercentang pada id opsi versi terbaru');
  assert.match(html, new RegExp(`id="${token}-q2_v2-q2v2_senin"[^>]*checked`), 'Q02 Senin harus tercentang pada id opsi versi terbaru');
  assert.match(html, /Apakah materi jelas\? \(diperbarui\) — Pertanyaan ini diperbarui/);
  assert.doesNotMatch(html, /Pilih hari favorit — Pertanyaan ini diperbarui/);
  assert.match(html, /Pilih kelompok — Pertanyaan baru/);
  assert.equal(count(html, /Pertanyaan ini diperbarui/g), 1, 'hanya pertanyaan yang berubah yang memakai tanda diperbarui');
});
