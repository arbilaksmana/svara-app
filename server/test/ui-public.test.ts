import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { prerender } from 'react-dom/static';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime.js';
import { PathnameContext, SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime.js';
import { ToastProvider } from '../../src/components/Toast.tsx';
import { HomePage } from '../../src/screens/Landing.tsx';
import { IntegrationDocsPage } from '../../src/screens/IntegrationDocs.tsx';
import { LoginPage } from '../../src/screens/Public.tsx';
import { RegisterPage } from '../../src/screens/Register.tsx';
import * as respondent from '../../src/screens/Respondent.tsx';
import { refreshBootstrap } from '../../src/lib/store.ts';
import { ROUTES } from '../../src/lib/routes.ts';
import {
  createConsent,
  getReceipt,
  publicContext,
  publicForm,
  submitResponse,
  type BootstrapData,
} from '../../src/lib/api.ts';
import { DEMO_SURVEY_TOKEN } from '../../src/lib/demo-survey.ts';
import {
  consumeFeedbackHandoff, consumeFeedbackPending, hasUnsentAttempt, markFeedbackPending, writeFeedbackHandoff,
} from '../../src/lib/draft.ts';

const unexpectedNavigation = () => { throw new Error('Render tidak boleh melakukan navigasi'); };
const router = {
  back: unexpectedNavigation, forward: unexpectedNavigation, refresh: unexpectedNavigation,
  hmrRefresh: unexpectedNavigation, push: unexpectedNavigation, replace: unexpectedNavigation,
  prefetch: unexpectedNavigation, bfcacheId: 'test',
};

function page(node: ReactNode, pathname: string, search = ''): ReactNode {
  return createElement(AppRouterContext.Provider, { value: router },
    createElement(PathnameContext.Provider, { value: pathname },
      createElement(SearchParamsContext.Provider, { value: new URLSearchParams(search) },
        createElement(ToastProvider, null, node))));
}

function render(node: ReactNode, pathname = '/', search = ''): string {
  return renderToStaticMarkup(page(node, pathname, search));
}

function count(html: string, pattern: RegExp): number {
  return [...html.matchAll(pattern)].length;
}

/** Tag pembuka elemen ber-id tertentu. */
function tagById(html: string, id: string): string {
  const tag = new RegExp(`<[a-z]+\\b[^>]*\\bid="${id}"[^>]*>`).exec(html)?.[0];
  assert.ok(tag, `Elemen #${id} harus dirender`);
  return tag;
}

function attr(tag: string, name: string): string | undefined {
  return new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];
}

/** Teks elemen ber-id tertentu (elemen tanpa anak bertag sama). */
function textById(html: string, id: string): string {
  const match = new RegExp(`<(\\w+)\\b[^>]*\\bid="${id}"[^>]*>([\\s\\S]*?)</\\1>`).exec(html);
  assert.ok(match, `Elemen #${id} harus dirender`);
  return match[2]!.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Kontrol harus ditandai tidak valid dan galatnya dibaca lewat aria-describedby. Galat menjadi alert hanya
 *  bila formulirnya tidak memakai ringkasan galat — itulah kontrak announceError pada Field (ui.tsx). */
function assertLinkedError(html: string, id: string, message: string, { expectAlert = false }: { expectAlert?: boolean } = {}) {
  const control = tagById(html, id);
  assert.equal(attr(control, 'aria-invalid'), 'true', `#${id} harus aria-invalid="true": ${control}`);
  const described = (attr(control, 'aria-describedby') ?? '').split(/\s+/).filter(Boolean);
  const errorId = described.find((ref) => textById(html, ref).includes(message));
  assert.ok(errorId, `aria-describedby #${id} harus menunjuk teks galat "${message}": ${control}`);
  const errorRole = attr(tagById(html, errorId), 'role');
  if (expectAlert) {
    assert.equal(errorRole, 'alert', `Galat #${errorId} harus diumumkan sebagai alert karena formulirnya tidak memakai ringkasan galat`);
  } else {
    assert.notEqual(errorRole, 'alert', `Galat #${errorId} tidak boleh menjadi alert tersendiri`);
  }
}

const REGISTER_ERRORS = [
  ['register-name', 'Nama minimal 2 karakter.'],
  ['register-email', 'Email wajib diisi.'],
  ['register-password', 'Kata sandi wajib diisi.'],
  ['register-confirmation', 'Ulangi kata sandi wajib diisi.'],
] as const;

test('UIX-23: empat galat registrasi tampil dalam satu ringkasan yang dapat difokus, bukan empat alert', () => {
  const html = render(createElement(RegisterPage), '/auth/register', 'state=validation');
  const alerts = [...html.matchAll(/<(\w+)\b[^>]*\brole="alert"[^>]*>[\s\S]*?<\/\1>/g)].map(([el]) => el);
  assert.equal(alerts.length, 1, `Harus ada tepat satu ringkasan galat ber-role alert, ditemukan ${alerts.length}`);
  const summary = alerts[0]!;
  assert.equal(attr(summary, 'tabindex'), '-1', 'Ringkasan galat harus dapat menerima fokus terprogram');
  for (const [id, message] of REGISTER_ERRORS) {
    assert.ok(summary.includes(message), `Ringkasan harus memuat "${message}"`);
    assert.match(summary, new RegExp(`href="#${id}"`), `Ringkasan harus menautkan galat ke #${id}`);
    assertLinkedError(html, id, message);
  }
});

type QuestionProps = Parameters<typeof respondent.QuestionField>[0];
const noop = () => {};

function renderQuestion(question: Partial<QuestionProps['q']>, highlightEmpty = false, options: QuestionProps['options'] = []): string {
  assert.equal(typeof respondent.QuestionField, 'function', 'QuestionField harus diekspor agar bisa dirender terpisah');
  const q: QuestionProps['q'] = {
    id: 'q_t1', code: 'T01', order: 1, type: 'short_text', required: true, section: 'Umum',
    label: 'Saran untuk perpustakaan', hint: null, group_code: null, dimension_code: null, option_ids: [], ...question,
  };
  return render(createElement(respondent.QuestionField, {
    q, token: 'tok_a', value: { optionId: null, text: '' }, setOption: noop, setText: noop, highlightEmpty, options,
  }), '/s/tok_a/form');
}

const CHOICE_OPTIONS: QuestionProps['options'] = [
  { id: 'opt_t1a', value: 1, label: 'Pilihan pertama' },
  { id: 'opt_t1b', value: 2, label: 'Pilihan kedua' },
];

const textarea = (html: string) => /<textarea\b[^>]*>/.exec(html)?.[0] ?? '';
const isRequired = (tag: string) => attr(tag, 'aria-required') === 'true' || /\srequired(?:=""|\s|>)/.test(tag);

test('UIX-21: isian singkat wajib berlabel wajib dan kontrolnya membawa status wajib', () => {
  const html = renderQuestion({ required: true });
  assert.doesNotMatch(html, /Opsional/, 'Isian wajib tidak boleh berlabel opsional');
  const control = textarea(html);
  assert.ok(isRequired(control), `Textarea isian wajib harus aria-required/required: ${control}`);
  const id = attr(control, 'id');
  assert.ok(id, 'Textarea harus punya id');
  const label = new RegExp(`<label\\b[^>]*\\bfor="${id}"[^>]*>([\\s\\S]*?)</label>`).exec(html)?.[1] ?? '';
  assert.match(label, /\(wajib\)/, `Label textarea harus menyebut wajib: ${label}`);

  const optional = renderQuestion({ required: false });
  assert.doesNotMatch(optional, /Opsional\./, 'Isian opsional tidak lagi memakai label fallback');
  assert.ok(!isRequired(textarea(optional)), 'Isian opsional tidak boleh ditandai wajib');
});

test('UIX-21: galat isian singkat wajib terhubung ke textarea dan diumumkan sebagai alert', () => {
  const html = renderQuestion({ required: true }, true);
  const id = attr(textarea(html), 'id');
  assert.ok(id, 'Textarea harus punya id');
  // Formulir responden tidak lagi memakai ringkasan galat (dihapus bersama fokus otomatis ke pertanyaan
  // pertama), jadi kontrak Field mengembalikan pengumuman alert; asosiasi aria-describedby tetap wajib.
  assertLinkedError(html, id, 'Item wajib ini belum diisi.', { expectAlert: true });
});

test('UIX-21: galat pilihan ganda dan skala terhubung ke tiap radio lewat aria-describedby', () => {
  for (const type of ['single_choice', 'likert'] as const) {
    const html = renderQuestion({ type, required: true }, true, CHOICE_OPTIONS);
    const errorId = 'err-q_t1';
    assert.match(html, new RegExp(`id="${errorId}"[^>]*>Pilih satu jawaban untuk pertanyaan ini`), `teks galat ${type} harus dirender`);
    const radios = [...html.matchAll(/<input\b[^>]*type="radio"[^>]*>/g)].map(([tag]) => tag);
    assert.ok(radios.length > 0, `${type} harus merender input radio`);
    for (const radio of radios) {
      const described = (attr(radio, 'aria-describedby') ?? '').split(/\s+/).filter(Boolean);
      assert.ok(described.includes(errorId), `radio ${type} harus membawa aria-describedby ke ${errorId}: ${radio}`);
      assert.equal(attr(radio, 'aria-invalid'), 'true', `radio ${type} harus aria-invalid saat galat tampil: ${radio}`);
    }
    const clean = renderQuestion({ type, required: true }, false, CHOICE_OPTIONS);
    for (const radio of [...clean.matchAll(/<input\b[^>]*type="radio"[^>]*>/g)].map(([tag]) => tag)) {
      assert.equal(attr(radio, 'aria-describedby'), undefined, `tanpa galat radio ${type} tidak membawa aria-describedby: ${radio}`);
    }
  }
});

test('SUSUN-RESP-01: petunjuk item tampil untuk semua tipe pertanyaan dan kode tidak dirender', () => {
  for (const type of ['likert', 'single_choice', 'short_text'] as const) {
    const html = renderQuestion({
      type,
      hint: 'Jangan tuliskan data identitas.',
    }, false);
    assert.match(html, /Jangan tuliskan data identitas\./, `hint harus tampil untuk ${type}`);
    assert.doesNotMatch(html, /T01/, `kode item tidak boleh tampil untuk ${type}`);
    assert.doesNotMatch(html, /<code\b/i, `caption kode tidak boleh dirender untuk ${type}`);
  }
});

test('SUSUN-RESP-02: isian singkat memakai label pertanyaannya sendiri dan tanpa fallback opsional', () => {
  const html = renderQuestion({ type: 'short_text', label: 'Ceritakan kendala Anda', required: false });
  assert.doesNotMatch(html, /Jawaban singkat/, 'label tetap Jawaban singkat tidak boleh menimpa label pertanyaan');
  assert.doesNotMatch(html, /Opsional\./, 'status opsional cukup dari tidak adanya tanda bintang');
  const id = attr(textarea(html), 'id');
  assert.ok(id, 'Textarea harus punya id');
  const label = new RegExp(`<label\\b[^>]*\\bfor="${id}"[^>]*>([\\s\\S]*?)</label>`).exec(html)?.[1] ?? '';
  assert.match(label, /Ceritakan kendala Anda/, `label textarea harus memakai label pertanyaan: ${label}`);
});

/* Spesifier non-literal: tipe `next` (NODE_ENV readonly) tidak ikut ke typecheck server, yang menimpa NODE_ENV di test lain. */
const notFound = await import(String(new URL('../../src/app/not-found.tsx', import.meta.url))) as {
  metadata?: { title?: unknown };
  default: () => ReactNode;
};

const PUBLIC_ROUTES = new Set<string>([ROUTES.home, ROUTES.respondentCode, ROUTES.login, ROUTES.register, ROUTES.privacy, ROUTES.terms, ROUTES.integrationDocs]);

test('UIX-24: halaman 404 memiliki judul dokumen spesifik', () => {
  assert.equal(notFound.metadata?.title, 'Halaman tidak ditemukan', 'not-found harus mengekspor judul dokumen spesifik');
});

test('judul dokumen halaman creator akurat dan berbahasa Indonesia', async () => {
  const pages = [
    ['../../src/app/creator/page.tsx', 'Daftar survei'],
    ['../../src/app/creator/org/page.tsx', 'Daftar survei organisasi'],
    ['../../src/app/creator/surveys/[id]/susun/page.tsx', 'Susun survei'],
    ['../../src/app/creator/surveys/[id]/history/page.tsx', 'Riwayat versi'],
    ['../../src/app/creator/surveys/[id]/results/page.tsx', 'Hasil per versi'],
    ['../../src/app/creator/surveys/[id]/settings/page.tsx', 'Pengaturan survei'],
    ['../../src/app/creator/surveys/[id]/share/page.tsx', 'Bagikan survei'],
  ] as const;
  for (const [path, title] of pages) {
    const page = await import(String(new URL(path, import.meta.url))) as { metadata?: { title?: unknown } };
    assert.equal(page.metadata?.title, title, `${path} harus mengekspor judul dokumen spesifik`);
  }
});

test('R-03: layar 404 yang dimuat terpisah diekspor sebagai fungsi, bukan lazy yang ditolak browser', async () => {
  const module = await import('../../src/components/NotFoundLazy.tsx');
  assert.equal(typeof module.NotFoundPage, 'function');
});

test('UIX-24: semua CTA halaman 404 menuju rute publik', async () => {
  // Layar 404 dimuat terpisah (R-03); seperti server Next, tunggu sampai isinya selesai dirender.
  const { prelude } = await prerender(page(createElement(notFound.default), '/tidak-ada'));
  const html = await new Response(prelude).text();
  const main = /<main\b[\s\S]*?<\/main>/.exec(html)?.[0] ?? '';
  const hrefs = [...main.matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)].map(([, href]) => href!);
  assert.ok(hrefs.length >= 2, `Halaman 404 harus menawarkan CTA utama dan sekunder, ditemukan ${hrefs.length}`);
  for (const href of hrefs) {
    assert.ok(PUBLIC_ROUTES.has(href), `CTA 404 harus menuju rute publik, bukan ${href}`);
  }
});

test('W2: landing menautkan dokumentasi integrasi publik dengan kontrak partner preview', () => {
  const landing = render(createElement(HomePage));
  assert.match(landing, /href="\/integration"/, 'Landing harus menautkan halaman dokumentasi integrasi');
  assert.match(landing, /Dokumentasi integrasi/);

  const html = render(createElement(IntegrationDocsPage), '/integration');
  assert.match(html, /Partner preview/);
  assert.match(html, /\/api\/v1\/integration\/v1\/surveys/);
  assert.match(html, /dipensiunkan, bukan dipertahankan sebagai alias/);
  assert.match(html, /administrator Svara/);
  assert.match(html, /120 permintaan per 10 menit/);
  assert.match(html, /schema_version/);
  assert.match(html, /free_text_included/);
});

/* Mockup ilustrasi statis di #kemampuan (aria-hidden) sengaja memakai label status kanonis; yang dijaga adalah data fixture. */
const withoutCapabilityMockups = (html: string) => html.replace(/<section id="kemampuan"[\s\S]*?<\/section>/, '');

test('UIX-09: landing tidak merender tabel contoh kosong berlabel "Terbit" untuk tamu', async (t) => {
  // NEW-UX-C: sebelum bootstrap (HTML SSR) modul survei masih berisi fixture klien, jadi panel contoh tidak dirender.
  const beforeBootstrap = render(createElement(HomePage));
  assert.equal(count(beforeBootstrap, /<table\b/g), 0, 'Tabel contoh fixture tidak boleh dirender sebelum bootstrap');
  assert.doesNotMatch(withoutCapabilityMockups(beforeBootstrap), />Terbit</, 'Lencana "Terbit" fixture tidak boleh tampil sebelum bootstrap');

  const data: BootstrapData = {
    account: null, surveys: [], versions: [], profiles: [], notices: [], surveyProfiles: {}, questions: [], options: [],
    invitations: [], publicLinks: [], assignments: [], settings: {}, grants: [], accounts: [], organizations: [], auditLogs: [],
    integrationEvents: [], dataRequests: [], serverTime: '2026-11-22T00:00:00Z',
  };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data }));
  await refreshBootstrap();
  const html = render(createElement(HomePage));
  assert.equal(count(html, /<table\b/g), 0, 'Tabel contoh tidak boleh dirender tanpa versi contoh');
  assert.doesNotMatch(withoutCapabilityMockups(html), />Terbit</, 'Lencana "Terbit" tidak boleh tampil untuk data contoh kosong');
  assert.doesNotMatch(html, /item pada versi aktif/, 'Keterangan jumlah item tidak boleh tampil tanpa versi aktif');
});

test('Auth: input kata sandi di halaman masuk dan daftar memiliki toggle tampil/sembunyi yang aksesibel', () => {
  const loginHtml = render(createElement(LoginPage), ROUTES.login);
  const loginToggles = loginHtml.match(/<button\b[^>]*\baria-label="Tampilkan kata sandi"[^>]*\baria-pressed="false"[^>]*>/g) ?? [];
  assert.equal(loginToggles.length, 1, 'Halaman masuk harus memiliki tepat satu toggle kata sandi');
  assert.match(loginHtml, /<button\b[^>]*>Lupa kata sandi\?<\/button>/, 'Lupa kata sandi menjadi tombol inline di section kiri, bukan tautan ke halaman baru');
  assert.match(loginHtml, /Belum punya akun\?/, 'login harus menjelaskan jalur pengguna baru');
  assert.match(loginHtml, /href="\/auth\/register"[^>]*>Daftar<\/a>/, 'login harus memiliki tautan daftar yang jelas');
  assert.doesNotMatch(loginHtml, /Baru di Svara\?/, 'jalur daftar di login tetap baris teks sederhana, bukan kartu');
  const loginSource = readFileSync(new URL('../../src/screens/Public.tsx', import.meta.url), 'utf8');
  assert.match(loginSource, /Email atau kata sandi tidak cocok|Periksa kembali alamat email dan kata sandi Anda/, 'galat login tetap generik');
  assert.match(loginSource, /atur ulang kata sandi/, 'bantuan gagal login memuat jalur lupa sandi');
  assert.match(loginSource, /buat akun/, 'bantuan gagal login memuat jalur buat akun');
  assert.doesNotMatch(loginSource, /email tidak terdaftar|akun tidak ditemukan|belum terdaftar/iu, 'UI login tidak boleh menyatakan email terdaftar atau tidak terdaftar');

  const forgotHtml = render(createElement(LoginPage), ROUTES.login, 'forgot=1');
  assert.match(forgotHtml, /<h1\b[^>]*>Lupa kata sandi<\/h1>/);
  assert.match(forgotHtml, /id="forgot-email"/);
  assert.match(forgotHtml, /Kirim tautan atur ulang/);
  assert.match(forgotHtml, /Kembali ke masuk/);

  const registerHtml = render(createElement(RegisterPage), ROUTES.register);
  const registerToggles = registerHtml.match(/<button\b[^>]*\baria-label="Tampilkan kata sandi"[^>]*\baria-pressed="false"[^>]*>/g) ?? [];
  assert.equal(registerToggles.length, 2, 'Halaman daftar harus memiliki toggle untuk kata sandi dan konfirmasi');
});

test('Halaman daftar: isian kode undangan yang terlipat tidak bisa difokus atau dibaca pembaca layar', () => {
  const html = render(createElement(RegisterPage), ROUTES.register);
  assert.match(html, /<button\b[^>]*\baria-expanded="false"[^>]*\baria-controls="register-invite-panel"/);
  assert.match(html, /<div\b[^>]*\bid="register-invite-panel"[^>]*\binert=""/);
});

test('Landing contoh formulir: token link-umum-demo berjalan client-side tanpa perlu server DB', async () => {
  const ctx = await publicContext(DEMO_SURVEY_TOKEN);
  assert.equal(ctx.state, 'active');
  assert.equal(ctx.canSubmit, true);
  assert.ok(ctx.questions.length > 0);

  const consent = await createConsent(DEMO_SURVEY_TOKEN, ctx.consent_version, null);
  assert.ok(consent.consent_id);

  const form = await publicForm(DEMO_SURVEY_TOKEN, consent.consent_id, 'form');
  assert.equal(form.consent.consent_id, consent.consent_id);

  const receipt = await submitResponse(DEMO_SURVEY_TOKEN, 'idem_demo_1', consent.consent_id, [], { respondent_name: 'Peserta Uji', respondent_email: 'uji@example.test' });
  assert.equal(receipt.status, 'recorded');

  const fetchedReceipt = await getReceipt(DEMO_SURVEY_TOKEN, receipt.response_id, 'idem_demo_1');
  assert.equal(fetchedReceipt.response_id, receipt.response_id);

  // Skala Likert pada contoh hanya memiliki label di ujung kiri & kanan (titik tengah kosong), dan menyertakan contoh gambar.
  const likertOptions = ctx.options.filter((o) => o.question_id === 'q_demo_ad01');
  assert.equal(likertOptions[0]?.label, 'Sangat tidak setuju');
  assert.equal(likertOptions[1]?.label, '');
  assert.equal(likertOptions[2]?.label, '');
  assert.equal(likertOptions[3]?.label, 'Sangat setuju');
  assert.ok((ctx.images?.length ?? 0) >= 1, 'Formulir contoh menyertakan minimal satu gambar');

  // Regresi Hapus pilihan: setelah optionId dihapus menjadi null, resolveRespondentAnswer harus mengembalikan kosong.
  const q1 = ctx.questions.find((q) => q.id === 'q_demo_ad01')!;
  const cleared = respondent.resolveRespondentAnswer(q1, { optionId: null, text: '', questionType: 'likert' }, ctx.options);
  assert.equal(cleared.option, undefined);
  assert.equal(cleared.answer, null);
});

test('W3: contoh formulir landing mengikuti token feedback env, tanpa env tetap demo lokal', () => {
  const denganEnv = render(createElement(HomePage, { feedbackToken: 'pl_UmpanBalik123' }));
  assert.match(denganEnv, /href="\/s\/pl_UmpanBalik123"/, 'Env terisi: contoh formulir mengarah ke survei kepuasan platform');
  assert.doesNotMatch(denganEnv, /link-umum-demo/, 'Env terisi: tautan demo lokal tidak dipakai');

  const tanpaEnv = render(createElement(HomePage, { feedbackToken: null }));
  assert.match(tanpaEnv, /href="\/s\/link-umum-demo"/, 'Tanpa env: contoh formulir tetap ke demo lokal');

  const envKosong = render(createElement(HomePage, { feedbackToken: '   ' }));
  assert.match(envKosong, /href="\/s\/link-umum-demo"/, 'Env hanya spasi diperlakukan sebagai tidak ada');
});

function testStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() { return items.size; },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => { items.delete(key); },
    setItem: (key, value) => { items.set(key, value); },
  };
}

test('undangan kepuasan hanya berlaku sekali untuk bukti baru yang cocok', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { value: testStorage(), configurable: true });
  try {
    const identity = { name: 'Sari', email: 'sari@example.test' };
    markFeedbackPending('token-asal', 'bukti-baru', identity);
    assert.equal(consumeFeedbackPending('token-lain', 'bukti-baru'), null);
    assert.deepEqual(consumeFeedbackPending('token-asal', 'bukti-baru'), identity);
    assert.equal(consumeFeedbackPending('token-asal', 'bukti-baru'), null);

    markFeedbackPending('token-asal', 'bukti-baru', identity);
    assert.equal(consumeFeedbackPending('token-asal', 'bukti-lama'), null);
  } finally {
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  }
});

test('nama dan email dititipkan di tab tujuan tanpa membuat draf responden', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const tab = { sessionStorage: testStorage() };
  Object.defineProperty(globalThis, 'sessionStorage', { value: testStorage(), configurable: true });
  try {
    const identity = { name: 'Sari', email: 'sari@example.test' };
    writeFeedbackHandoff(tab, 'token-kepuasan', { ...identity, ...{ age: '25' } });
    assert.equal(consumeFeedbackHandoff('token-kepuasan'), null);
    Object.defineProperty(globalThis, 'sessionStorage', { value: tab.sessionStorage, configurable: true });
    assert.equal(hasUnsentAttempt('token-kepuasan'), false);
    assert.deepEqual(consumeFeedbackHandoff('token-kepuasan'), identity);
    assert.equal(consumeFeedbackHandoff('token-kepuasan'), null);
  } finally {
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  }
});
