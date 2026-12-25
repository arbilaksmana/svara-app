import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime.js';
import { PathnameContext, SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime.js';
import { ToastProvider } from '../../src/components/Toast.tsx';
import { TooltipProvider } from '../../src/components/ui/tooltip.tsx';
import { CreatorBanner, IconActionButton, IconActionLink } from '../../src/screens/creator-ui.tsx';
import { HistoryPage, ResultsPage, SharePage } from '../../src/screens/CreatorData.tsx';
import * as CreatorDataModule from '../../src/screens/CreatorData.tsx';
import { SusunPage } from '../../src/screens/CreatorSusun.tsx';
import * as SusunModule from '../../src/screens/CreatorSusun.tsx';
import { SurveyWorkspaceChrome } from '../../src/screens/creator-workspace.tsx';
import { QuestionChoiceOptions } from '../../src/components/survey-render.tsx';
import * as WorkspaceModule from '../../src/screens/creator-workspace.tsx';
import { getResponses } from '../../src/lib/api.ts';
import type { BootstrapData } from '../../src/lib/api.ts';
import { allowNavigation } from '../../src/lib/navigation-guard.tsx';
import * as store from '../../src/lib/store.ts';
import { surveys, versions, questions as fixtureQuestions, options as fixtureOptions } from '../../src/lib/fixtures/surveys.ts';
import type { AccessGrant, Account, Invitation, PublicLink, Survey, SurveyVersion } from '../../src/lib/types.ts';
import { withIconClass } from '../../src/components/rune-icon.tsx';
import { Copy } from 'runeicons-react/icons/Copy';

const CopyIcon = withIconClass(Copy);

const unexpectedNavigation = () => { throw new Error('Render tidak boleh melakukan navigasi'); };
const router = {
  back: unexpectedNavigation, forward: unexpectedNavigation, refresh: unexpectedNavigation,
  hmrRefresh: unexpectedNavigation, push: unexpectedNavigation, replace: unexpectedNavigation,
  prefetch: unexpectedNavigation, bfcacheId: 'test',
};

function render(node: ReactNode, pathname: string, search = ''): string {
  return renderToStaticMarkup(
    createElement(AppRouterContext.Provider, { value: router },
      createElement(PathnameContext.Provider, { value: pathname },
        createElement(SearchParamsContext.Provider, { value: new URLSearchParams(search) },
          createElement(ToastProvider, null, createElement(TooltipProvider, null, node))))),
  );
}

const baseSurvey: Survey = { ...surveys[0]! };
const baseVersion: SurveyVersion = { ...versions[0]! };
const susunFixture = {
  survey: { ...surveys.find((item) => item.id === 's_demo1')! },
  versions: versions.filter((item) => item.survey_id === 's_demo1').map((item) => ({ ...item, question_ids: [...item.question_ids] })),
  questions: fixtureQuestions.filter((item) => item.version_id.startsWith('v_demo1_')).map((item) => ({ ...item, option_ids: [...item.option_ids] })),
  options: fixtureOptions.filter((item) => item.question_id.includes('_v2') || ['q_ad01', 'q_ts01'].includes(item.question_id)).map((item) => ({ ...item })),
};

const OWNER = {
  id: 'u_pemilik', display_name: 'Pemilik Survei', email: 'pemilik@svara.local',
  role: 'creator', status: 'active', organization_id: 'org_smk',
} as const satisfies Account & { email: string };
const OFFICER = {
  id: 'u_petugas', display_name: 'Petugas Data', email: 'petugas@svara.local',
  role: 'creator', status: 'active', organization_id: null,
} as const satisfies Account & { email: string };

function survey(id: string, overrides: Partial<Survey> = {}): Survey {
  return { ...baseSurvey, id, owner_id: OWNER.id, title: `Survei ${id}`, ...overrides };
}

function version(id: string, surveyId: string, overrides: Partial<SurveyVersion> = {}): SurveyVersion {
  return { ...baseVersion, id, survey_id: surveyId, question_ids: [], ...overrides };
}

function bootstrapPayload(data: Partial<BootstrapData>): BootstrapData {
  return {
    account: OWNER, surveys: [], versions: [], profiles: [], notices: [], surveyProfiles: {}, questions: [], options: [],
    invitations: [], publicLinks: [], assignments: [], settings: {}, grants: [], accounts: [], organizations: [],
    auditLogs: [], integrationEvents: [], dataRequests: [], serverTime: '2026-12-07T00:00:00Z',
    ...data,
  };
}

async function hydrate(mock: TestContext['mock'], data: Partial<BootstrapData>): Promise<void> {
  const payload = bootstrapPayload(data);
  mock.method(globalThis, 'fetch', async () => Response.json({ data: payload }));
  await store.refreshBootstrap();
}

function row(html: string, text: string): string {
  const match = [...html.matchAll(/<(tr|li)\b[^>]*>[\s\S]*?<\/\1>/g)].find(([markup]) => markup.includes(text));
  assert.ok(match, `Baris dengan ${text} harus dirender`);
  return match[0];
}

function source(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8');
}

function member<T>(module: unknown, name: string): T {
  return (module as Record<string, unknown>)[name] as T;
}

async function hydrateSusun(mock: TestContext['mock']): Promise<void> {
  await hydrate(mock, {
    surveys: [{ ...susunFixture.survey, owner_id: OWNER.id }],
    versions: susunFixture.versions.map((item) => ({ ...item, question_ids: [...item.question_ids] })),
    questions: susunFixture.questions.map((item) => ({ ...item, option_ids: [...item.option_ids] })),
    options: susunFixture.options.map((item) => ({ ...item })),
  });
}

/* 1 — edit terakhir tidak hilang saat berpindah rute */
test('CTF-01: guard navigasi menyerahkan navigasi dirty ke flush asynchronous, bukan confirm sinkron', () => {
  const navigations: string[] = [];
  let prevented = false;
  const event = {
    defaultPrevented: false,
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    currentTarget: { getAttribute: () => '/creator/surveys/s_demo1/share' },
    preventDefault: () => { prevented = true; },
  } as unknown as Parameters<typeof allowNavigation>[0];
  const allowed = allowNavigation(event, {
    dirty: true,
    message: 'Perubahan belum disimpan.',
    navigate: (href) => { navigations.push(href); },
  });
  assert.equal(allowed, false, 'navigasi asli ditahan agar flush dapat selesai lebih dulu');
  assert.equal(prevented, true, 'navigasi asli selalu ditahan, termasuk pemanggil yang hanya berhenti saat false');
  assert.deepEqual(navigations, ['/creator/surveys/s_demo1/share']);
});

test('CTF-01: Susun memasang provider guard dan flush unmount; menu workspace tidak memakai reload penuh', async (t) => {
  await hydrateSusun(t.mock);
  const susun = source('src/screens/CreatorSusun.tsx');
  const workspace = source('src/screens/creator-workspace.tsx');
  assert.match(susun, /NavigationGuardProvider/);
  assert.match(susun, /flushPendingSave|saver\.flush\(\(\) => draftRef\.current\)/);
  assert.doesNotMatch(workspace, /window\.location\.href/);
  assert.match(workspace, /if \(persist\)[\s\S]{0,180}await persist\(\)[\s\S]{0,360}duplicateVersion\(id\)/, 'duplikat dari editor menyimpan draf lebih dulu agar tidak memakai versi basi');
  const html = render(createElement(SusunPage, { id: 's_demo1' }), '/creator/surveys/s_demo1/susun');
  assert.match(html, /data-survey-workspace="chrome"/);
});

/* 2 — retry penyimpanan */
test('CTF-02: retry autosave memakai backoff bertahap dan banner gagal punya Coba lagi', () => {
  const retryDelay = member<(attempt: number) => number>(SusunModule, 'retryDelayForAttempt');
  assert.equal(typeof retryDelay, 'function', 'helper backoff retry harus tersedia');
  if (typeof retryDelay === 'function') {
    assert.equal(retryDelay(0), 1000);
    assert.equal(retryDelay(1), 2000);
    assert.equal(retryDelay(2), 4000);
    assert.equal(retryDelay(8), 15000, 'backoff dibatasi agar tetap responsif');
  }
  const Banner = member<(props: { state: 'error' | 'conflict'; message: string; onRetry: () => void }) => ReactNode>(SusunModule, 'SaveFailureBanner');
  assert.equal(typeof Banner, 'function', 'banner kegagalan simpan harus tersedia sebagai seam SSR');
  if (typeof Banner === 'function') {
    const html = render(createElement(Banner, { state: 'error', message: 'Server tidak dapat dijangkau.', onRetry: () => undefined }), '/creator/surveys/s_demo1/susun');
    assert.match(html, /Coba lagi/);
    assert.match(html, /role="alert"/);
    const conflict = render(createElement(Banner, { state: 'conflict', message: 'Konflik.', onRetry: () => undefined }), '/creator/surveys/s_demo1/susun');
    assert.match(conflict, /Muat ulang/);
    assert.doesNotMatch(conflict, /Coba lagi/, 'konflik 409 tidak boleh diretry sebelum muat ulang');
  }
});

/* 3 — seleksi keyboard */
test('CTF-03: kartu pertanyaan terseleksi saat fokus masuk, bukan hanya saat klik', () => {
  const susun = source('src/screens/CreatorSusun.tsx');
  assert.match(susun, /onFocusCapture=/);
});

/* 4 dan 5 — checklist terbit lengkap dan tombol menunggu pratinjau */
test('CTF-04: checklist terbit menampilkan semua masalah beserta jumlah total', () => {
  const Checklist = member<(props: { problems: string[] }) => ReactNode>(WorkspaceModule, 'PublishChecklist');
  assert.equal(typeof Checklist, 'function', 'komponen checklist terbit harus tersedia');
  if (typeof Checklist === 'function') {
    const problems = Array.from({ length: 9 }, (_, index) => `Masalah ${index + 1}`);
    const html = render(createElement(Checklist, { problems }), '/creator/surveys/s_demo1/susun');
    assert.match(html, /9 masalah/);
    assert.match(html, /Masalah 9/);
    assert.match(html, /overflow-y-auto/);
  }
});

test('CTF-05: aksi Terbitkan di dialog tetap nonaktif selama pratinjau server belum selesai', () => {
  const disabled = member<(info: { errors: string[]; affected: number; changed: boolean } | null, problemCount: number, acknowledged: boolean) => boolean>(WorkspaceModule, 'publishSubmitDisabled');
  assert.equal(typeof disabled, 'function', 'helper status tombol terbit harus tersedia');
  if (typeof disabled === 'function') {
    assert.equal(disabled(null, 0, true), true, 'publishInfo null berarti pratinjau belum selesai');
    assert.equal(disabled({ errors: [], affected: 0, changed: false }, 0, false), false);
    assert.equal(disabled({ errors: ['x'], affected: 0, changed: false }, 0, true), true);
    assert.equal(disabled({ errors: [], affected: 2, changed: true }, 0, false), true);
    assert.equal(disabled({ errors: [], affected: 2, changed: true }, 0, true), false);
  }
  const workspace = source('src/screens/creator-workspace.tsx');
  assert.match(workspace, /setPublishInfo\(null\)[\s\S]*?previewSurveyChange/, 'pratinjau lama tidak boleh membuat dialog berikutnya tampak sudah selesai');
});

/* 6 — urut ulang opsi */
test('CTF-06: pindah opsi mempertahankan nilai posisional 1..N, tetapi nilai legacy ikut labelnya', () => {
  const move = member<<T extends { value: number | null }>(options: T[], from: number, to: number) => T[]>(SusunModule, 'moveOptionPreservingValueSemantics');
  assert.equal(typeof move, 'function', 'helper reorder opsi harus tersedia');
  if (typeof move === 'function') {
    const positional = [
      { key: 'a', label: 'A', value: 1 },
      { key: 'b', label: 'B', value: 2 },
      { key: 'c', label: 'C', value: 3 },
    ];
    const movedPositional = move(positional, 2, 0);
    assert.deepEqual(movedPositional.map((option) => [option.key, option.value]), [['c', 1], ['a', 2], ['b', 3]]);
    const legacy = [
      { key: 'a', label: 'A', value: 8 },
      { key: 'b', label: 'B', value: 5 },
      { key: 'c', label: 'C', value: 6 },
    ];
    const movedLegacy = move(legacy, 2, 0);
    assert.deepEqual(movedLegacy.map((option) => [option.key, option.value]), [['c', 6], ['a', 8], ['b', 5]], 'nilai legacy tidak dinormalisasi diam-diam');
  }
});

/* 7 — fokus pertanyaan/bagian baru */
test('CTF-07: pertanyaan atau bagian baru memindahkan fokus ke isian labelnya', () => {
  const selector = member<(target:
    | { kind: 'question'; key: string }
    | { kind: 'section'; index: number }
    | { kind: 'option-menu'; questionKey: string; optionKey: string }
    | { kind: 'add-option'; questionKey: string }
  ) => string>(SusunModule, 'focusTargetSelector');
  assert.equal(typeof selector, 'function', 'helper target fokus harus tersedia');
  if (typeof selector === 'function') {
    assert.equal(selector({ kind: 'question', key: 'q-baru' }), '[data-question-key="q-baru"] textarea[aria-label^="Label pertanyaan"]');
    assert.equal(selector({ kind: 'section', index: 1 }), 'textarea[aria-label="Nama bagian 2"]', 'bagian baru fokus ke nama bagian, bukan label pertanyaan pertama');
    assert.equal(selector({ kind: 'option-menu', questionKey: 'q-1', optionKey: 'o-2' }), '[data-question-key="q-1"] [data-option-menu-key="o-2"]', 'pindah opsi mengembalikan fokus ke menu opsi yang sama');
    assert.equal(selector({ kind: 'add-option', questionKey: 'q-1' }), '[data-question-key="q-1"] [data-add-option="q-1"]', 'hapus opsi terakhir jatuh ke Tambah opsi');
  }
  const susun = source('src/screens/CreatorSusun.tsx');
  assert.match(susun, /pendingFocusRef\.current = \{ kind: 'question', key: question\.key \}/);
  assert.match(susun, /pendingFocusRef\.current = \{ kind: 'section', index: sections\.length \}/);
  assert.match(susun, /pendingFocusRef\.current = \{ kind: 'option-menu', questionKey, optionKey \}/, 'pindah opsi menjadwalkan fokus ke tombol menu yang berpindah');
  assert.match(susun, /\{ kind: 'add-option', questionKey \}/, 'hapus tanpa tetangga menjadwalkan fokus ke Tambah opsi');
});

/* 8 — nama bagian bentrok */
test('CTF-08: rename bagian men-trim nama, mempertahankan bentrok, dan membersihkan draf yatim', () => {
  const change = member<(value: string, ownKey: string, keys: string[], preferred: number) => { renameTo: string | null; draft: string | null; conflictIndex: number | null }>(SusunModule, 'sectionNameChangeFor');
  assert.equal(typeof change, 'function', 'helper rename bagian harus tersedia');
  const prune = member<(drafts: Record<string, string>, keys: string[]) => Record<string, string>>(SusunModule, 'pruneSectionNameDrafts');
  assert.equal(typeof prune, 'function', 'helper pembersih draf bagian harus tersedia');
  const commit = member<(value: string, ownKey: string, keys: string[], preferred: number) => { renameTo: string | null; draft: string | null; conflictIndex: number | null }>(SusunModule, 'sectionNameCommitFor');
  assert.equal(typeof commit, 'function', 'helper commit trim nama bagian harus tersedia');
  if (typeof change === 'function' && typeof commit === 'function') {
    assert.deepEqual(change('  Layanan  ', 'Bagian 1', ['Bagian 1', 'Bagian 2'], 1), { renameTo: null, draft: '  Layanan  ', conflictIndex: null }, 'spasi tepi ditahan sementara agar nama multi-kata tetap bisa diketik');
    assert.deepEqual(commit('  Layanan  ', 'Bagian 1', ['Bagian 1', 'Bagian 2'], 1), { renameTo: 'Layanan', draft: null, conflictIndex: null }, 'nama di-trim saat commit/simpan');
    assert.deepEqual(change('Layanan Guru', 'Bagian 1', ['Bagian 1', 'Bagian 2'], 1), { renameTo: 'Layanan Guru', draft: null, conflictIndex: null });
    assert.deepEqual(change('Bagian 2', 'Bagian 1', ['Bagian 1', 'Bagian 2'], 1), { renameTo: null, draft: 'Bagian 2', conflictIndex: 1 });
    assert.equal(change('   ', 'Bagian 1', ['Bagian 1', 'Bagian 2'], 1).renameTo, 'Bagian 1', 'nama kosong kembali ke nama bawaan bagiannya');
  }
  if (typeof prune === 'function') {
    assert.deepEqual(prune({ 'Bagian 1': 'Bentrok', 'Bagian lama': 'Yatim' }, ['Bagian 1']), { 'Bagian 1': 'Bentrok' });
  }
});

/* 9 — token bootstrap menang atas token sesi basi */
test('CTF-09: token aktif dari bootstrap menggantikan token sessionStorage yang berbeda', () => {
  const replace = member<(storedToken: string | null, bootstrapToken: string | null, bootstrapActive: boolean) => boolean>(CreatorDataModule, 'shouldReplaceStoredPublicLinkToken');
  assert.equal(typeof replace, 'function', 'helper pemilihan token harus tersedia');
  if (typeof replace === 'function') {
    assert.equal(replace('tok_lama', 'tok_baru', true), true);
    assert.equal(replace('tok_lama', 'tok_baru', false), false, 'token bootstrap untuk tautan nonaktif tidak menggantikan');
    assert.equal(replace('tok_sama', 'tok_sama', true), false);
    assert.equal(replace(null, 'tok_baru', true), true);
    assert.equal(replace('tok_lama', null, true), false);
  }
});

/* 10 — saveSettings menyegarkan bootstrap */
test('CTF-10: saveSettings membaca ulang bootstrap agar consent_required survei tidak basi', async (t) => {
  const payload = bootstrapPayload({
    surveys: [survey('s_settings_refresh', { consent_required: 'wajib_upload' })],
    settings: { s_settings_refresh: { allowResults: true, allowIndividual: true, consentRequired: 'wajib_upload' } },
  });
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const path = String(input);
    calls.push(`${method} ${path}`);
    if (method === 'PUT') return Response.json({ data: { ok: true } });
    return Response.json({ data: payload });
  });
  await store.saveSettings('s_settings_refresh', true, true, 'wajib_upload');
  assert.ok(calls.some((call) => call.startsWith('PUT /api/v1/surveys/s_settings_refresh/settings')), calls.join(','));
  assert.ok(calls.some((call) => call.startsWith('GET /api/v1/bootstrap')), `bootstrap harus dimuat ulang; terlihat: ${calls.join(',')}`);
});

/* 11 — grant kedaluwarsa */
test('CTF-11: grant kedaluwarsa tidak dihitung dan layar hasil menyatakan akses sudah berakhir', async (t) => {
  const active = member<(grant: Pick<AccessGrant, 'expires_at'>, now?: number) => boolean>(store, 'grantActive');
  assert.equal(typeof active, 'function', 'helper grantActive klien harus tersedia');
  if (typeof active === 'function') {
    const now = Date.parse('2026-12-07T00:00:00Z');
    assert.equal(active({ expires_at: null }, now), true);
    assert.equal(active({ expires_at: '2026-12-08T00:00:00Z' }, now), true);
    assert.equal(active({ expires_at: '2026-12-06T00:00:00Z' }, now), false);
    assert.equal(active({ expires_at: '2026-12-07T00:00:00Z' }, now), false, 'tepat pada expires_at sudah tidak aktif, sama seperti server');
    assert.equal(active({ expires_at: 'bukan tanggal' }, now), false);
  }

  const expiredGrant: AccessGrant = {
    id: 'g_expired', account_id: OFFICER.id, survey_id: 's_grant_expired',
    can_read_individual: true, can_export: true, can_read_free_text: true,
    purpose: 'Pendampingan', expires_at: '2020-01-01T00:00:00Z',
  };
  await hydrate(t.mock, {
    account: OFFICER,
    surveys: [survey('s_grant_expired', { status: 'published', current_version_id: 'v_grant_expired' })],
    versions: [version('v_grant_expired', 's_grant_expired', { status: 'published', published_at: '2026-11-03T03:00:00Z' })],
    settings: { s_grant_expired: { allowResults: true, allowIndividual: true, consentRequired: 'tidak' } },
    grants: [expiredGrant],
  });
  const html = render(createElement(ResultsPage, { id: 's_grant_expired' }), '/creator/surveys/s_grant_expired/results');
  assert.match(html, /Akses kamu sudah berakhir/);
});

/* 12 — pagination jawaban individual */
test('CTF-12: klien responses memakai limit/offset dan mempertahankan metadata pagination', async (t) => {
  const requested: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    requested.push(String(input));
    return Response.json({
      data: [{ id: 'r_51', respondent_id: 'p_51', submitted_at: '2026-12-01T00:00:00Z', collection_mode: 'standalone', identity_source: 'local', answers: [] }],
      pagination: { total: 130, limit: 50, offset: 50 },
    });
  });
  const page = await getResponses('s_page', { limit: 50, offset: 50 });
  assert.equal(requested[0], '/api/v1/surveys/s_page/responses?limit=50&offset=50', 'permintaan bawaan memakai gabungan semua versi');
  assert.equal(page.pagination.total, 130);
  assert.equal(page.pagination.offset, 50);
  assert.equal(page.data.length, 1);
});

test('CTF-12: kontrol pagination menyatakan Menampilkan X dari N dan menawarkan Muat lebih banyak', () => {
  const Control = member<(props: { shown: number; total: number; busy: boolean; onLoadMore: () => void }) => ReactNode>(CreatorDataModule, 'ResponsesPaginationControl');
  assert.equal(typeof Control, 'function', 'kontrol pagination jawaban harus tersedia');
  if (typeof Control === 'function') {
    const html = render(createElement(Control, { shown: 100, total: 130, busy: false, onLoadMore: () => undefined }), '/creator/surveys/s/results');
    assert.match(html, /Menampilkan 100 dari 130/);
    assert.match(html, /Muat lebih banyak/);
    const done = render(createElement(Control, { shown: 130, total: 130, busy: false, onLoadMore: () => undefined }), '/creator/surveys/s/results');
    assert.doesNotMatch(done, /Muat lebih banyak/);
  }
});

/* 13 — status undangan efektif */
test('CTF-13: undangan aktif yang lewat expires_at berbadge Kedaluwarsa; expires kosong Tanpa batas', async (t) => {
  const effective = member<(invitation: Pick<Invitation, 'status' | 'expires_at'>, now?: number) => Invitation['status']>(CreatorDataModule, 'invitationEffectiveStatus');
  assert.equal(typeof effective, 'function', 'helper status undangan efektif harus tersedia');
  if (typeof effective === 'function') {
    const now = Date.parse('2026-12-07T00:00:00Z');
    assert.equal(effective({ status: 'active', expires_at: '2026-12-06T23:59:59Z' }, now), 'expired');
    assert.equal(effective({ status: 'active', expires_at: '2026-12-08T00:00:00Z' }, now), 'active');
    assert.equal(effective({ status: 'revoked', expires_at: '2020-01-01T00:00:00Z' }, now), 'revoked');
    assert.equal(effective({ status: 'active', expires_at: null }, now), 'active');
  }

  const inviteBase: Invitation = {
    id: 'inv_base', assignment_id: 'asg_1', survey_id: 's_invitation_status', version_id: 'v_invitation_status',
    code: 'UND-1', status: 'active', expires_at: null, used_at: null, revoked_at: null, token_hash: 'hash',
  };
  await hydrate(t.mock, {
    surveys: [survey('s_invitation_status', { status: 'published', current_version_id: 'v_invitation_status' })],
    versions: [version('v_invitation_status', 's_invitation_status', { status: 'published', published_at: '2026-11-03T03:00:00Z' })],
    assignments: [
      { id: 'asg_expired', survey_id: 's_invitation_status', version_id: 'v_invitation_status', label: 'Kelas kedaluwarsa', participant_ref: 'P-EXP' },
      { id: 'asg_open', survey_id: 's_invitation_status', version_id: 'v_invitation_status', label: 'Kelas aktif', participant_ref: 'P-OPEN' },
    ],
    invitations: [
      { ...inviteBase, id: 'inv_expired', assignment_id: 'asg_expired', code: 'EXP-1', expires_at: '2020-01-01T00:00:00Z' },
      { ...inviteBase, id: 'inv_open', assignment_id: 'asg_open', code: 'OPEN-1', expires_at: null },
    ],
  });
  const html = render(createElement(SharePage, { id: 's_invitation_status' }), '/creator/surveys/s_invitation_status/share');
  assert.match(row(html, 'Kelas kedaluwarsa'), /Kedaluwarsa/);
  assert.doesNotMatch(row(html, 'Kelas kedaluwarsa'), />Aktif</);
  assert.match(row(html, 'Kelas aktif'), /Tanpa batas/);
});

/* 14 dan 15 — detail jawaban dan status arsip */
test('CTF-14: detail jawaban memakai question_code bila label pertanyaan tidak ditemukan', () => {
  const label = member<(questionLabel: string | undefined, code: string) => string>(CreatorDataModule, 'answerQuestionLabel');
  assert.equal(typeof label, 'function', 'helper label jawaban harus tersedia');
  if (typeof label === 'function') {
    assert.equal(label(undefined, 'Q17'), 'Q17');
    assert.equal(label('Label asli', 'Q17'), 'Label asli');
  }
});

test('CTF-15: state demo closed tidak mengubah status survei published menjadi arsip', async (t) => {
  await hydrate(t.mock, {
    surveys: [survey('s_history_state', { status: 'published', current_version_id: 'v_history_state' })],
    versions: [version('v_history_state', 's_history_state', { status: 'published', published_at: '2026-11-03T03:00:00Z' })],
  });
  const html = render(createElement(HistoryPage, { id: 's_history_state' }), '/creator/surveys/s_history_state/history', 'state=closed');
  assert.match(html, />Arsipkan survei</);
  assert.doesNotMatch(html, />Pulihkan survei</);
});

/* 16 — aksesibilitas */
test('CTF-16A: drag handle dekoratif dan pertanyaan tetap punya alternatif tombol', async (t) => {
  await hydrateSusun(t.mock);
  const html = render(createElement(SusunPage, { id: 's_demo1' }), '/creator/surveys/s_demo1/susun');
  assert.doesNotMatch(html, /aria-label="Seret (bagian|pertanyaan)/);
  const susun = source('src/screens/CreatorSusun.tsx');
  assert.match(susun, /Naikkan bagian \$\{sectionIndex \+ 1\}/);
  assert.match(susun, /label="Naikkan pertanyaan"/);
});

test('CTF-23: rentang skala dibangun ulang tanpa kehilangan label ujung dan label tengah lama', () => {
  const rangeFor = member<(options: Array<{ value: number | null }>) => { kind: 'standard'; start: number; end: number } | { kind: 'nonstandard' }>(SusunModule, 'scaleRangeForOptions');
  const rebuild = member<(options: Array<{ key: string; label: string; value: number | null }>, start: number, end: number) => Array<{ key: string; label: string; value: number | null }>>(SusunModule, 'scaleOptionsForRange');
  const normalize = SusunModule.normalizedScaleOptions;
  assert.equal(typeof rangeFor, 'function', 'deteksi rentang skala harus tersedia');
  assert.equal(typeof rebuild, 'function', 'pembangun ulang rentang skala harus tersedia');
  if (typeof rangeFor !== 'function' || typeof rebuild !== 'function' || typeof normalize !== 'function') return;
  const standard = [1, 2, 3, 4, 5].map((value, index) => ({ key: `o${value}`, value, label: ['Tidak setuju', '', 'Kadang', '', 'Sangat setuju'][index]! }));
  assert.deepEqual(rangeFor(standard), { kind: 'standard', start: 1, end: 5 });
  const rebuilt = rebuild(standard, 0, 4);
  assert.deepEqual(rebuilt.map((option) => option.value), [0, 1, 2, 3, 4]);
  assert.equal(rebuilt[0]?.label, 'Tidak setuju', 'label ujung awal pindah ke titik awal baru');
  assert.equal(rebuilt[4]?.label, 'Sangat setuju', 'label ujung akhir pindah ke titik akhir baru');
  assert.equal(rebuilt[3]?.label, 'Kadang', 'label tengah lama dipertahankan per nilai');
  assert.equal(rebuilt[1]?.label, '', 'titik tengah tanpa label lama tetap kosong');
  assert.equal(rangeFor([{ value: 1 }, { value: 3 }]).kind, 'nonstandard');
  assert.equal(rangeFor([{ value: 5 }, { value: 6 }]).kind, 'nonstandard');
  assert.equal(rangeFor(Array.from({ length: 12 }, (_, index) => ({ value: index + 1 }))).kind, 'nonstandard');
  const normalized = normalize([{ key: 'a', label: 'Rendah', value: 3 }, { key: 'b', label: '', value: 7 }, { key: 'c', label: 'Tinggi', value: 9 }], 'ascending');
  assert.deepEqual(normalized.options.map((option) => [option.label, option.value]), [['Rendah', 1], ['', 2], ['Tinggi', 3]]);
  assert.equal(normalized.dropped, 0);
  const tooLong = normalize(Array.from({ length: 12 }, (_, index) => ({ key: `x${index}`, label: `L${index}`, value: index })), 'ascending');
  assert.equal(tooLong.options.length, 10, 'rentang 0 sampai 9 memuat maksimal 10 titik');
  assert.deepEqual([tooLong.options[0]?.value, tooLong.options.at(-1)?.value], [0, 9]);
  assert.equal(tooLong.dropped, 2);
});

test('editor menerima skala turun 5 sampai 1, 4 sampai 0, dan 10 sampai 1', () => {
  for (const [start, end] of [[5, 1], [4, 0], [10, 1]] as const) {
    const options = Array.from({ length: start - end + 1 }, (_, index) => ({
      key: `o${index}`, value: start - index, label: index === 0 ? 'Sangat setuju' : '',
    }));
    const html = render(createElement(SusunModule.ScaleRangeEditor, {
      question: { key: 'q-turun', options },
      questionIndex: 0,
      onRangeChange: () => undefined,
      onEndpointLabelChange: () => undefined,
      onNormalize: () => undefined,
    }), '/creator/surveys/s_demo1/susun');
    assert.doesNotMatch(html, /Rentang tidak standar/);
    assert.match(html, new RegExp(`Dari ${start} sampai ${end}`));
    assert.match(html, /aria-label="Arah skor"[\s\S]*?>Turun</);
    assert.match(html, new RegExp(`${start} Label \\(opsional\\)</span><textarea[^>]*>Sangat setuju</textarea>`));
  }
});

test('mengubah arah atau jumlah titik tidak memindahkan label ujung skala', () => {
  const original = [
    { key: 'first', label: 'Sangat setuju', value: 5 },
    { key: 'o4', label: 'Setuju', value: 4 },
    { key: 'o3', label: 'Netral', value: 3 },
    { key: 'o2', label: '', value: 2 },
    { key: 'last', label: 'Sangat tidak setuju', value: 1 },
  ];
  const rebuild = SusunModule.scaleOptionsForRange;
  assert.deepEqual(rebuild(original, 1, 5), [
    { key: 'first', label: 'Sangat setuju', value: 1 },
    { key: 'o4', label: 'Setuju', value: 2 },
    { key: 'o3', label: 'Netral', value: 3 },
    { key: 'o2', label: '', value: 4 },
    { key: 'last', label: 'Sangat tidak setuju', value: 5 },
  ]);
  const expanded = rebuild(original, 6, 1);
  assert.deepEqual(expanded.map(({ value }) => value), [6, 5, 4, 3, 2, 1]);
  const shortened = rebuild(expanded, 6, 0);
  assert.deepEqual(shortened.map(({ value }) => value), [6, 5, 4, 3, 2, 1, 0]);
  const reduced = rebuild(shortened, 4, 0);
  assert.deepEqual(reduced.map(({ value, label }) => [value, label]), [
    [4, 'Sangat setuju'], [3, 'Netral'], [2, ''], [1, ''], [0, 'Sangat tidak setuju'],
  ]);
  assert.deepEqual([reduced[0]?.key, reduced.at(-1)?.key], ['first', 'last']);
});

test('normalisasi skala lama menyarankan arah yang jelas dan meminta pilihan bila skornya bercampur', () => {
  const question = (values: number[]) => ({
    key: 'q-lama', options: values.map((value, index) => ({
      key: `o${index}`, label: ['Pilihan pertama', 'Pilihan tengah', 'Pilihan terakhir'][index] ?? '', value,
    })),
  });
  const panel = (values: number[]) => render(createElement(SusunModule.ScaleRangeEditor, {
    question: question(values),
    questionIndex: 0,
    onRangeChange: () => undefined,
    onEndpointLabelChange: () => undefined,
    onNormalize: () => undefined,
  }), '/creator/surveys/s_demo1/susun');
  assert.match(panel([8, 4, 0]), /Sesuaikan ke rentang turun/);
  assert.match(panel([0, 4, 8]), /Sesuaikan ke rentang naik/);
  for (const values of [[8, 1, 4], [5, 5, 5]]) {
    const html = panel(values);
    assert.match(html, /Pilih arah skor/);
    assert.match(html, /<button[^>]*disabled=""[^>]*>Sesuaikan ke rentang<\/button>/);
  }
  const options = question([8, 4, 0]).options;
  assert.deepEqual(SusunModule.normalizedScaleOptions(options, 'descending').options, [
    { key: 'o0', label: 'Pilihan pertama', value: 2 },
    { key: 'o1', label: 'Pilihan tengah', value: 1 },
    { key: 'o2', label: 'Pilihan terakhir', value: 0 },
  ]);
  const oversized = question([15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 0]);
  oversized.options[11]!.label = 'Ujung kanan';
  const normalized = SusunModule.normalizedScaleOptions(oversized.options, 'descending');
  assert.deepEqual(normalized.options.map(({ value }) => value), [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
  assert.equal(normalized.options.at(-1)?.label, 'Ujung kanan');
  assert.equal(normalized.dropped, 2);
});

test('CTF-24: panel rentang skala memakai select, label ujung, dan tidak menawarkan edit per titik', () => {
  const Panel = member<(props: { question: { key: string; options: Array<{ key: string; label: string; value: number | null }> }; questionIndex: number; onRangeChange: (start: number, end: number) => void; onEndpointLabelChange: (end: 'start' | 'end', value: string) => void; onNormalize: () => void }) => ReactNode>(SusunModule, 'ScaleRangeEditor');
  assert.equal(typeof Panel, 'function', 'panel rentang skala harus tersedia');
  if (typeof Panel !== 'function') return;
  const question = { key: 'q1', options: [1, 2, 3, 4, 5].map((value, index) => ({ key: `o${value}`, value, label: ['Tidak setuju', '', 'Netral', '', 'Sangat setuju'][index]! })) };
  const html = render(createElement(Panel, { question, questionIndex: 0, onRangeChange: () => undefined, onEndpointLabelChange: () => undefined, onNormalize: () => undefined }), '/creator/surveys/s_demo1/susun');
  assert.match(html, /aria-label="Nilai awal skala"/);
  assert.match(html, /aria-label="Nilai akhir skala"/);
  assert.match(html, /sampai/);
  assert.match(html, /Label \(opsional\)/);
  assert.equal([...html.matchAll(/maxLength="300"/g)].length, 2, 'kedua label ujung memakai batas label opsi');
  assert.match(html, /Label titik tengah dari versi sebelumnya tetap tampil ke responden\./);
  assert.doesNotMatch(html, /Sesuaikan ke rentang/, 'rentang standar tidak memerlukan tindakan normalisasi');
  const zeroQuestion = { key: 'q0', options: Array.from({ length: 10 }, (_, index) => ({ key: `z${index}`, value: index, label: '' })) };
  const zero = render(createElement(Panel, { question: zeroQuestion, questionIndex: 0, onRangeChange: () => undefined, onEndpointLabelChange: () => undefined, onNormalize: () => undefined }), '/creator/surveys/s_demo1/susun');
  assert.notEqual(zero.indexOf('>0<'), -1, 'nilai awal 0 harus tampil di Select, tidak boleh diperlakukan falsy');
  const one = render(createElement(Panel, { question, questionIndex: 0, onRangeChange: () => undefined, onEndpointLabelChange: () => undefined, onNormalize: () => undefined }), '/creator/surveys/s_demo1/susun');
  assert.notEqual(one.indexOf('>1<'), -1, 'nilai awal 1 tetap tampil');
  const odd = render(createElement(Panel, { question: { key: 'q2', options: [{ key: 'a', value: 3, label: 'Rendah' }, { key: 'b', value: 7, label: 'Tinggi' }] }, questionIndex: 0, onRangeChange: () => undefined, onEndpointLabelChange: () => undefined, onNormalize: () => undefined }), '/creator/surveys/s_demo1/susun');
  assert.match(odd, /Rentang tidak standar/);
  assert.match(odd, /Sesuaikan ke rentang/);
  const susun = source('src/screens/CreatorSusun.tsx');
  assert.match(susun, /renderOptionLabel=\{question\.type === 'single_choice'/, 'isian per titik hanya untuk Pilihan');
  assert.match(susun, /question\.type === 'single_choice' && <div className="mt-2">[\s\S]{0,500}Tambah opsi/, 'Tambah opsi hanya untuk Pilihan');
});

test('CTF-25: radio skala berlabel kosong memakai angka sebagai nama aksesibel dan tidak menampilkan Opsi n', () => {
  const html = render(createElement(QuestionChoiceOptions, {
    type: 'likert',
    name: 'q-skala',
    interactive: true,
    options: [
      { id: 'a', label: 'Tidak setuju', value: 0 },
      { id: 'b', label: '', value: 1 },
      { id: 'c', label: 'Sangat setuju', value: 2 },
    ],
  }), '/p/token');
  assert.match(html, /aria-label="0, Tidak setuju"/);
  assert.match(html, /aria-label="1"/);
  assert.match(html, /aria-label="2, Sangat setuju"/);
  assert.doesNotMatch(html, /Opsi 1/, 'label kosong tidak diganti teks Opsi n');
  assert.match(html, /Tidak setuju/);
  assert.match(html, /Sangat setuju/);
});

test('CTF-27: transisi Pilihan dan Skala mengikuti model rentang', () => {
  const convert = member<(question: { key: string; code: string; type: 'likert' | 'single_choice'; required: boolean; section: string; label: string; hint: string; dimension_code: string; direction: null; options: Array<{ key: string; label: string; value: number }> }, type: 'likert' | 'single_choice') => { options: Array<{ label: string; value: number }> }>(SusunModule, 'withQuestionType');
  const drops = member<(question: { type: 'likert' | 'single_choice'; options: Array<{ label: string; value: number }> }, type: 'likert' | 'single_choice' | 'short_text') => boolean>(SusunModule, 'typeChangeDropsOptions');
  assert.equal(typeof convert, 'function');
  if (typeof convert !== 'function' || typeof drops !== 'function') return;
  const question = { key: 'q', code: 'Q1', type: 'single_choice' as const, required: true, section: 'Bagian 1', label: 'Pertanyaan', hint: '', dimension_code: '', direction: null, options: [{ key: 'a', label: 'Kurang', value: 1 }, { key: 'b', label: 'Cukup', value: 2 }] };
  const asScale = convert(question, 'likert');
  assert.deepEqual(asScale.options.map((option) => [option.value, option.label]), [[1, 'Kurang'], [2, ''], [3, ''], [4, ''], [5, 'Cukup']]);
  const back = convert({ ...question, type: 'likert' as const, options: asScale.options.map((option, index) => ({ key: `s${index}`, ...option })) }, 'single_choice');
  assert.deepEqual(back.options.map((option) => option.label), ['Kurang', '2', '3', '4', 'Cukup']);
  const six = { type: 'single_choice' as const, options: Array.from({ length: 6 }, (_, index) => ({ label: `L${index}`, value: index + 1 })) };
  assert.equal(drops(six, 'likert'), true, 'lebih dari lima opsi akan dibuang saat menjadi skala 1-5');
  assert.equal(drops({ ...six, options: six.options.slice(0, 5) }, 'likert'), false);
});

test('CTF-26: validasi draf mengizinkan label kosong hanya pada Skala', () => {
  const problems = member<(draft: { title: string; purpose: string; object_label: string; instructions: string; questions: Array<{ key: string; code: string; type: 'likert' | 'single_choice' | 'short_text'; required: boolean; section: string; label: string; hint: string; dimension_code: string; direction: null; options: Array<{ key: string; label: string; value: number }> }> }) => string[]>(WorkspaceModule, 'draftProblems');
  const base = { title: 'Judul', purpose: 'Tujuan', object_label: '', instructions: '', questions: [] as Array<{ key: string; code: string; type: 'likert' | 'single_choice' | 'short_text'; required: boolean; section: string; label: string; hint: string; dimension_code: string; direction: null; options: Array<{ key: string; label: string; value: number }> }> };
  const question = (type: 'likert' | 'single_choice', labels: string[]) => ({ key: 'q', code: 'Q1', type, required: true, section: 'Bagian 1', label: 'Pertanyaan', hint: '', dimension_code: '', direction: null, options: labels.map((label, index) => ({ key: `o${index}`, label, value: index + 1 })) });
  assert.equal(typeof problems, 'function');
  if (typeof problems !== 'function') return;
  assert.equal(problems({ ...base, questions: [question('likert', ['', '', ''])] }).some((item) => item.includes('label opsi wajib')), false, 'Skala boleh memakai angka saja');
  assert.equal(problems({ ...base, questions: [question('likert', ['Setuju', 'setuju', ''])] }).some((item) => item.includes('kembar')), true, 'label kembar tidak kosong tetap ditolak');
  assert.equal(problems({ ...base, questions: [question('single_choice', ['', 'Setuju'])] }).some((item) => item.includes('label opsi wajib')), true, 'Pilihan tetap wajib berlabel');
});

test('CTF-16B: kontrol edit opsi berupa satu tombol menu nyata 44px', () => {
  const Controls = member<(props: { questionIndex: number; optionIndex: number; optionKey: string; direction: 'horizontal' | 'vertical'; canDelete: boolean; canMoveUp: boolean; canMoveDown: boolean; onMoveUp: () => void; onMoveDown: () => void; onDelete: () => void }) => ReactNode>(SusunModule, 'OptionEditControls');
  assert.equal(typeof Controls, 'function', 'kontrol edit opsi harus tersedia');
  if (typeof Controls === 'function') {
    const html = render(createElement(Controls, {
      questionIndex: 0, optionIndex: 1, optionKey: 'o-2', direction: 'horizontal', canDelete: true, canMoveUp: true, canMoveDown: true,
      onMoveUp: () => undefined, onMoveDown: () => undefined, onDelete: () => undefined,
    }), '/creator/surveys/s_demo1/susun');
    assert.match(html, /aria-label="Atur opsi 2 pertanyaan 1"/);
    assert.equal([...html.matchAll(/<button\b/g)].length, 1, 'tiap opsi hanya punya satu tombol kontrol editor');
    for (const label of ['Naikkan opsi 2 pertanyaan 1', 'Turunkan opsi 2 pertanyaan 1', 'Hapus opsi 2 pertanyaan 1']) {
      assert.doesNotMatch(html, new RegExp(`aria-label="${label}"`));
    }
    assert.match(html, /size-11/);
  }
});

test('CTF-22: item menu opsi mengikuti arah tata letak, batas, dan minimum dua opsi', () => {
  const menuItems = member<(direction: 'horizontal' | 'vertical', state: { canDelete: boolean; canMoveUp: boolean; canMoveDown: boolean }) => Array<{ id: string; label: string; destructive?: boolean; disabledReason?: string | null }>>(SusunModule, 'optionMenuItems');
  assert.equal(typeof menuItems, 'function', 'helper item menu opsi harus tersedia');
  if (typeof menuItems !== 'function') return;
  const horizontal = menuItems('horizontal', { canDelete: false, canMoveUp: false, canMoveDown: true });
  assert.deepEqual(horizontal.map((item) => item.id), ['move-back', 'move-forward', 'delete']);
  assert.equal(horizontal[0]?.label, 'Geser ke kiri');
  assert.equal(horizontal[1]?.label, 'Geser ke kanan');
  assert.equal(horizontal[0]?.disabledReason, 'Opsi paling kiri');
  assert.equal(horizontal[2]?.disabledReason, 'Minimal 2 opsi');
  assert.equal(horizontal[2]?.destructive, true);
  const vertical = menuItems('vertical', { canDelete: true, canMoveUp: true, canMoveDown: false });
  assert.equal(vertical[0]?.label, 'Naikkan');
  assert.equal(vertical[1]?.label, 'Turunkan');
  assert.equal(vertical[1]?.disabledReason, 'Opsi paling bawah');
  assert.equal(vertical[2]?.disabledReason, null);
  assert.match(source('src/screens/Respondent.tsx'), /QuestionChoiceOptions/);
  assert.doesNotMatch(source('src/screens/Respondent.tsx'), /renderOptionSuffix/, 'kontrol edit opsi tidak boleh masuk render responden');
});

test('CTF-16C: kontrol disabled dalam tooltip memakai aria-disabled pada tombol nyata', async (t) => {
  const linkHtml = render(createElement(IconActionLink, { to: '/creator', label: 'Buka', icon: CopyIcon, disabled: true, disabledReason: 'Token belum tampil' }), '/creator');
  assert.match(linkHtml, /<button\b[^>]*aria-disabled="true"/);
  assert.doesNotMatch(linkHtml, /<button\b[^>]*disabled=""[^>]*aria-label="Buka"/);
  const actionHtml = render(createElement(IconActionButton, { label: 'Salin', icon: CopyIcon, disabled: true, disabledReason: 'Token belum tampil', onClick: () => undefined }), '/creator');
  assert.match(actionHtml, /<button\b[^>]*aria-disabled="true"/);
  assert.match(actionHtml, /Token belum tampil/);

  await hydrate(t.mock, {
    surveys: [survey('s_no_draft', { status: 'published', current_version_id: 'v_no_draft' })],
    versions: [version('v_no_draft', 's_no_draft', { status: 'published', published_at: '2026-11-03T03:00:00Z' })],
  });
  const chrome = render(createElement(SurveyWorkspaceChrome, { id: 's_no_draft', activeTab: 'results' }), '/creator/surveys/s_no_draft/results');
  assert.match(chrome, /aria-disabled="true"/);
  assert.doesNotMatch(chrome, /data-survey-workspace="publish-button"[^>]*disabled=""|disabled=""[^>]*data-survey-workspace="publish-button"/);
});

test('CTF-16D: banner danger/warning memakai role alert; judul truncate punya teks penuh; scroll padding cukup', async (t) => {
  const danger = render(createElement(CreatorBanner, { tone: 'danger', title: 'Gagal', children: 'Coba lagi' }), '/creator');
  const warning = render(createElement(CreatorBanner, { tone: 'warning', title: 'Perhatian', children: 'Periksa' }), '/creator');
  const neutral = render(createElement(CreatorBanner, { tone: 'neutral', title: 'Info', children: 'Catatan' }), '/creator');
  assert.match(danger, /role="alert"/);
  assert.match(warning, /role="alert"/);
  assert.match(neutral, /role="status"/);

  await hydrate(t.mock, {
    surveys: [survey('s_long_title', { title: 'Judul survei yang sangat panjang dan tidak boleh hilang dari pembaca layar' })],
    versions: [version('v_long_title', 's_long_title')],
  });
  const chrome = render(createElement(SurveyWorkspaceChrome, { id: 's_long_title', activeTab: 'results' }), '/creator/surveys/s_long_title/results');
  assert.match(chrome, /title="Judul survei yang sangat panjang dan tidak boleh hilang dari pembaca layar"/);
  assert.match(source('src/app/globals.css'), /scroll-padding-block-start:\s*160px/);
});

/* 17 — warna/UI */
test('CTF-17: konfirmasi pulihkan memakai tone primary, salin tautan standar, transisi eksplisit', () => {
  const tone = member<(action: 'close' | 'archive' | 'restore' | 'delete' | null) => 'danger' | 'primary'>(CreatorDataModule, 'historyActionTone');
  assert.equal(typeof tone, 'function', 'helper tone aksi riwayat harus tersedia');
  if (typeof tone === 'function') {
    assert.equal(tone('restore'), 'primary');
    assert.equal(tone('archive'), 'danger');
  }
  assert.match(source('src/screens/CreatorData.tsx'), /variant="secondary"[\s\S]{0,220}Salin tautan/);
  assert.doesNotMatch(source('src/components/ui/button.tsx'), /transition-all/);
  assert.doesNotMatch(source('src/components/ui/table.tsx'), /transition-all/);
});

/* 18 — tulisan */
test('CTF-18: istilah undangan dan penjelasan token memakai bahasa awam yang konsisten', async (t) => {
  const dataSource = source('src/screens/CreatorData.tsx');
  assert.doesNotMatch(dataSource, /Penyebut nol tidak dibagi/);
  assert.match(dataSource, /Kode undangan/);
  assert.doesNotMatch(dataSource, /Kode tampilan/);

  const link: PublicLink = {
    id: 'pl_copy', survey_id: 's_copywriting', version_id: 'v_copywriting', token: '', url: '', label: 'Tautan umum', status: 'active', expires_at: null,
  };
  await hydrate(t.mock, {
    surveys: [survey('s_copywriting', { status: 'published', current_version_id: 'v_copywriting' })],
    versions: [version('v_copywriting', 's_copywriting', { status: 'published', published_at: '2026-11-03T03:00:00Z' })],
    publicLinks: [link],
  });
  const html = render(createElement(SharePage, { id: 's_copywriting' }), '/creator/surveys/s_copywriting/share');
  assert.match(html, /Ganti tautan/);
  assert.doesNotMatch(html, /Tampilkan token|Cetak ulang memakai|Terbitkan token baru dan hentikan tautan lama/);
});

/* 19 — hasil semua versi */
test('CTF-19: hasil tidak lagi memiliki pilihan versi dan penanda perubahan memakai changed_at', () => {
  const presence = member<(presentIn: number[]) => string>(CreatorDataModule, 'combinedPresenceLabel');
  assert.equal(typeof presence, 'function', 'helper kehadiran lintas versi harus tersedia');
  const changed = member<(item: { changed?: boolean; changed_at?: string | null }) => string | null>(CreatorDataModule, 'changedVersionsLabel');
  assert.equal(typeof changed, 'function', 'helper penanda perubahan lintas versi harus tersedia');
  if (typeof presence === 'function') {
    assert.equal(presence([1, 2]), 'Ada di v1–v2');
    assert.equal(presence([2]), 'Sejak v2');
    assert.equal(presence([1, 3]), 'Ada di v1, v3');
  }
  if (typeof changed === 'function') {
    assert.match(changed({ changed: true, changed_at: '2026-11-03T03:00:00Z' }) ?? '', /^Diubah 3 November 2026 pukul 10\.00 WIB$/);
    assert.equal(changed({ changed: true, changed_at: null }), 'Diubah pada versi terbaru');
    assert.equal(changed({ changed: false }), null);
  }
  const dataSource = source('src/screens/CreatorData.tsx');
  assert.match(dataSource, /version_number/, 'kolom versi tetap tampil pada jawaban individual gabungan');
  assert.doesNotMatch(dataSource, /id="pilih-versi"/, 'model baru tidak punya pemilih versi');
  assert.doesNotMatch(dataSource, /by_version/, 'UI tidak lagi membagi ringkasan per versi');
  assert.doesNotMatch(dataSource, /Unduh CSV semua versi|Semua versi · kolom versi disertakan/);
});

test('CTF-19: kartu ringkasan menggabungkan jawaban dan menandai opsi lama', () => {
  const Card = member<(props: { item: unknown; index: number; showPresence: boolean }) => ReactNode>(CreatorDataModule, 'CombinedSummaryItemCard');
  assert.equal(typeof Card, 'function', 'kartu ringkasan lintas versi harus tersedia sebagai seam SSR');
  if (typeof Card !== 'function') return;
  const item = {
    question_id: 'q1', code: 'Q1', section: 'Umum', label: 'Seberapa puas Anda?', type: 'single_choice', required: true,
    answered: 18, skipped: 2, total: 20, free_text_count: 0,
    options: [
      { option_id: 'o_baru', label: 'Baru', value: 1, count: 8 },
      { option_id: 'o_lama', label: 'Lama', value: 1, count: 10, legacy: true },
    ],
    present_in: [1, 2], changed: true, changed_at: '2026-11-03T03:00:00Z',
  };
  const html = render(createElement(Card, { item, index: 0, showPresence: true }), '/creator/surveys/s/results');
  assert.match(html, /Diubah 3 November 2026 pukul 10\.00 WIB/);
  assert.match(html, /Ada di v1–v2/);
  assert.match(html, /opsi lama/);
  assert.match(html, /Lama/);
  assert.match(html, /Baru/);
  assert.doesNotMatch(html, /v1: 10 terjawab|v2: 8 terjawab|Pertanyaan di v1/);
  const singleVersionHtml = render(createElement(Card, {
    item: { ...item, present_in: [1], changed: false, changed_at: null }, index: 0, showPresence: false,
  }), '/creator/surveys/s/results');
  assert.doesNotMatch(singleVersionHtml, /Ada di v1/);
});

test('CTF-19-followup: layar hasil memanggil bentuk gabungan server tanpa parameter versi', () => {
  const dataSource = source('src/screens/CreatorData.tsx');
  assert.match(dataSource, /getSummary\(id\)/);
  assert.match(dataSource, /getResponses\(id, \{/);
  assert.match(dataSource, /downloadExport\(id, 'csv'/);
  assert.doesNotMatch(dataSource, /version=all/);
});

/* 20 — teks model tautan stabil */
test('CTF-20: teks siklus versi menjelaskan satu tautan terbaru tanpa masa tenggang', () => {
  const history = source('src/screens/CreatorData.tsx');
  assert.doesNotMatch(history, /24 jam|masa tenggang/i);
  assert.match(history, /Satu tautan umum selalu membuka versi terbit terbaru/);
  assert.match(history, /jawaban lama tetap tergabung dalam hasil/i);
  assert.match(history, /Kembalikan ke versi ini/);
  const landing = source('src/screens/Landing.tsx');
  assert.doesNotMatch(landing, /24 jam|masa tenggang/i);
  assert.match(landing, /Tautan yang sama selalu membuka versi terbit terbaru/);
  assert.match(landing, /Hasil gabungan/);
});

/* 21 — submit versi yang digantikan */
test('CTF-21: survey_updated membawa responden kembali ke formulir dengan peringatan versi terbaru', async () => {
  const { ApiError } = await import('../../src/lib/api.ts');
  const respondent = await import('../../src/screens/Respondent.tsx');
  const isUpdated = member<(error: unknown) => boolean>(respondent, 'isSurveyUpdatedError');
  const isRenewal = member<(error: unknown) => boolean>(respondent, 'isConsentRenewalError');
  const prepare = member<(token: string, error: unknown) => Promise<'form' | 'intro' | null>>(respondent, 'prepareUpdatedSurveyRedirect');
  assert.equal(typeof isUpdated, 'function', 'helper deteksi survey_updated harus tersedia');
  assert.equal(typeof isRenewal, 'function', 'helper deteksi consent_renewal_required harus tersedia');
  assert.equal(typeof prepare, 'function', 'helper persiapan alih rute harus tersedia');
  if (typeof isUpdated === 'function') {
    assert.equal(isUpdated(new ApiError(409, { code: 'survey_updated', error: 'Survei baru saja diperbarui.' })), true);
    assert.equal(isUpdated(new ApiError(409, { code: 'submission_closed', error: 'ditutup' })), false);
  }
  if (typeof isRenewal === 'function') {
    assert.equal(isRenewal(new ApiError(409, { code: 'consent_renewal_required', error: 'setujui ulang' })), true);
  }
  const respondentSource = source('src/screens/Respondent.tsx');
  assert.match(respondentSource, /role="alert"/);
  assert.match(respondentSource, /Survei baru saja diperbarui\. Mohon periksa ulang jawaban Anda\./);
  assert.match(source('src/lib/draft.ts'), /migratePreviousDraft/);
  assert.doesNotMatch(respondentSource, /Buka ulang tautan/);
});

test('ONE-LINK-01: Bagikan menampilkan satu Tautan umum dan Undangan khusus berbahasa awam', async (t) => {
  const linkRow: PublicLink = {
    id: 'pl_one', survey_id: 's_one', version_id: 'v_one', token: '', url: '', label: 'Tautan umum', status: 'active', expires_at: null,
  };
  await hydrate(t.mock, {
    surveys: [survey('s_one', { status: 'published', current_version_id: 'v_one' })],
    versions: [version('v_one', 's_one', { status: 'published', published_at: '2026-11-03T03:00:00Z' })],
    publicLinks: [linkRow],
  });
  const html = render(createElement(SharePage, { id: 's_one' }), '/creator/surveys/s_one/share');
  assert.match(html, /Tautan umum/);
  assert.match(html, /Undangan khusus/);
  assert.match(html, /siapa saja boleh mengisi survei/);
  assert.match(html, /setiap peserta hanya boleh mengisi sekali/);
  assert.match(html, /Ganti tautan/);
  assert.doesNotMatch(html, /Daftar tautan umum survei|Terbitkan token baru dan hentikan tautan lama/);
  const dataSource = source('src/screens/CreatorData.tsx');
  assert.match(dataSource, /Tautan umum yang lama langsung berhenti berlaku/);
});

test('SHARE-SIMPLE-01: undangan khusus kosong berada dalam satu kartu berisi formulir tanpa toolbar tabel', async (t) => {
  const linkRow: PublicLink = {
    id: 'pl_share_simple', survey_id: 's_share_simple', version_id: 'v_share_simple', token: '', url: '', label: 'Tautan umum', status: 'active', expires_at: null,
  };
  await hydrate(t.mock, {
    surveys: [survey('s_share_simple', { status: 'published', current_version_id: 'v_share_simple' })],
    versions: [version('v_share_simple', 's_share_simple', { status: 'published', published_at: '2026-11-03T03:00:00Z' })],
    publicLinks: [linkRow],
  });
  const html = render(createElement(SharePage, { id: 's_share_simple' }), '/creator/surveys/s_share_simple/share');

  assert.equal((html.match(/data-slot="card"/g) ?? []).length, 2, 'Bagikan hanya punya kartu Tautan umum dan satu kartu Undangan khusus');
  assert.equal((html.match(/<h2[^>]*>Undangan khusus<\/h2>/g) ?? []).length, 1);
  assert.doesNotMatch(html, /Buat undangan baru/);
  assert.doesNotMatch(html, /Lihat riwayat versi/);

  const titleAt = html.indexOf('Undangan khusus');
  const labelAt = html.indexOf('Nama kelompok penerima');
  const expiryAt = html.indexOf('Berlaku sampai');
  const createAt = html.indexOf('Buat kode undangan');
  const emptyAt = html.indexOf('Belum ada undangan khusus.');
  assert.ok(titleAt >= 0 && labelAt > titleAt && expiryAt > labelAt && createAt > expiryAt && emptyAt > createAt,
    'urutan dalam kartu harus judul, formulir, lalu keadaan daftar kosong');
  assert.equal((html.match(/Kode tidak berlaku setelah tanggal ini\./g) ?? []).length, 1, 'hint tanggal hanya tampil sekali');
  assert.doesNotMatch(html, /Cari undangan…|Baris per halaman|Halaman sebelumnya|Daftar undangan khusus survei|<table[\s>]/,
    'toolbar, paginasi, dan tabel kosong tidak dirender saat belum ada undangan');
  assert.doesNotMatch(html, /Kode untuk mengisi tidak sama dengan ID peserta dalam berkas ekspor\./,
    'catatan teknis daftar tidak tampil saat daftar masih kosong');
});

test('SHARE-SIMPLE-02: undangan khusus berisi menampilkan tabel di bawah formulir dengan catatan singkat', async (t) => {
  await hydrate(t.mock, {
    surveys: [survey('s_share_filled', { status: 'published', current_version_id: 'v_share_filled' })],
    versions: [version('v_share_filled', 's_share_filled', { status: 'published', published_at: '2026-11-03T03:00:00Z' })],
    assignments: [{ id: 'asg_share_filled', survey_id: 's_share_filled', version_id: 'v_share_filled', label: 'Kelas XI', participant_ref: 'P-01' }],
    invitations: [{
      id: 'inv_share_filled', assignment_id: 'asg_share_filled', survey_id: 's_share_filled', version_id: 'v_share_filled', code: 'UND-XI',
      status: 'active', expires_at: null, used_at: null, revoked_at: null, token_hash: 'hash', token: 'tok_share_filled',
    }],
  });
  const html = render(createElement(SharePage, { id: 's_share_filled' }), '/creator/surveys/s_share_filled/share');

  assert.equal((html.match(/data-slot="card"/g) ?? []).length, 2, 'daftar tetap berada di kartu Undangan khusus, bukan kartu baru');
  assert.doesNotMatch(html, /Buat undangan baru|Lihat riwayat versi/);
  const createAt = html.indexOf('Buat kode undangan');
  const tableAt = html.indexOf('Daftar undangan khusus survei');
  assert.ok(createAt >= 0 && tableAt > createAt, 'tabel undangan berada di bawah formulir');
  assert.equal(html.indexOf('Kode untuk mengisi tidak sama dengan ID peserta dalam berkas ekspor.'), -1, 'catatan teknis lama dihapus');
  assert.match(html, /Cari undangan…/);
  assert.match(html, /Baris per halaman/);
  assert.match(html, /UND-XI/);
});

test('ONE-LINK-02: Riwayat menjadi log versi dengan aksi kembalikan ke draf', async (t) => {
  await hydrate(t.mock, {
    surveys: [survey('s_hist_one', { status: 'published', current_version_id: 'v_hist_two' })],
    versions: [
      version('v_hist_one', 's_hist_one', { number: 1, status: 'closed', published_at: '2026-11-01T03:00:00Z' }),
      version('v_hist_two', 's_hist_one', { number: 2, status: 'published', published_at: '2026-11-03T03:00:00Z' }),
    ],
  });
  const html = render(createElement(HistoryPage, { id: 's_hist_one' }), '/creator/surveys/s_hist_one/history');
  assert.match(html, /Log versi terbit/);
  assert.match((html.match(/Kembalikan ke versi ini/g) ?? []).length >= 2 ? 'cukup' : '', /cukup/);
  assert.match(html, /Jumlah item/);
  const dataSource = source('src/screens/CreatorData.tsx');
  assert.match(dataSource, /restoreSurveyVersion\(id, target\.id\)/);
  assert.match(dataSource, /ROUTES\.creatorSusun\(id\)/);
});

test('CFB-01: tombol kembali chrome berupa ikon 44px dengan nama dan tooltip yang sama', async (t) => {
  await hydrateSusun(t.mock);
  const html = render(createElement(SurveyWorkspaceChrome, { id: 's_demo1', activeTab: 'susun' }), '/creator/surveys/s_demo1/susun');
  assert.match(html, /aria-label="Kembali ke daftar survei"/);
  const labelAt = html.indexOf('aria-label="Kembali ke daftar survei"');
  const around = html.slice(Math.max(0, labelAt - 500), labelAt + 900);
  assert.match(around, /size-11/);
  assert.doesNotMatch(html, />← Survei</, 'teks kembali lama tidak lagi menjadi label visual');
  assert.match(source('src/screens/creator-workspace.tsx'), /TooltipContent>\{label\}<\/TooltipContent>|Kembali ke daftar survei/, 'tooltip ikon memakai nama aksi yang sama');
});

test('CFB-02: setiap titik skala menampilkan skor, label, dan status pilihan', () => {
  const html = render(createElement(QuestionChoiceOptions, {
    type: 'likert',
    name: 'q-skala-dots',
    interactive: true,
    selectedId: 'b',
    options: [
      { id: 'a', label: 'Tidak setuju', value: 1 },
      { id: 'b', label: '', value: 2 },
      { id: 'c', label: '', value: 3 },
      { id: 'd', label: '', value: 4 },
      { id: 'e', label: 'Sangat setuju', value: 5 },
    ],
  }), '/p/token');
  assert.match(html, /data-likert-connector="true"/, 'titik dihubungkan satu garis horizontal');
  assert.equal((html.match(/data-likert-dot="true"/g) ?? []).length, 5, 'setiap titik dirender sebagai dot');
  assert.ok(html.indexOf('data-likert-dot="true"') < html.indexOf('>1</span>'), 'angka berada setelah/dot di atas angka');
  assert.match(html, /aria-label="1, Tidak setuju"/);
  assert.match(html, /aria-label="2"/);
  assert.match(html, /aria-label="5, Sangat setuju"/);
  assert.match(html, /bg-action/, 'titik terpilih terisi');
  assert.match(html, /ring-2/, 'titik terpilih punya ring, bukan hanya warna');
  assert.match(html, /has-\[:focus-visible\]:ring/, 'fokus keyboard terlihat');
  assert.match(html, /<label[^>]*for="q-skala-dots-a"[^>]*>[\s\S]*?>1<\/span><span[^>]*>Tidak setuju<\/span><\/label>/);
});

test('CFB-02: editor skala membatasi rentang standar maksimal sepuluh titik', () => {
  const rangeFor = member<(options: Array<{ value: number | null }>) => { kind: 'standard'; start: number; end: number } | { kind: 'nonstandard' }>(SusunModule, 'scaleRangeForOptions');
  const normalize = SusunModule.normalizedScaleOptions;
  assert.equal(typeof rangeFor, 'function');
  assert.equal(typeof normalize, 'function');
  if (typeof rangeFor !== 'function' || typeof normalize !== 'function') return;
  assert.deepEqual(rangeFor(Array.from({ length: 10 }, (_, index) => ({ value: index + 1 }))), { kind: 'standard', start: 1, end: 10 });
  assert.deepEqual(rangeFor(Array.from({ length: 10 }, (_, index) => ({ value: index }))), { kind: 'standard', start: 0, end: 9 });
  assert.equal(rangeFor(Array.from({ length: 11 }, (_, index) => ({ value: index }))).kind, 'nonstandard', '0 sampai 10 adalah skala lama tidak standar');
  const normalized = normalize(Array.from({ length: 12 }, (_, index) => ({ key: `x${index}`, label: '', value: index })), 'ascending');
  assert.equal(normalized.options.length, 10, 'normalisasi maksimal sepuluh titik');
  assert.deepEqual([normalized.options[0]?.value, normalized.options.at(-1)?.value], [0, 9]);
  assert.equal(normalized.dropped, 2);
  const Panel = member<(props: { question: { key: string; options: Array<{ key: string; label: string; value: number | null }> }; questionIndex: number; onRangeChange: (start: number, end: number) => void; onEndpointLabelChange: (end: 'start' | 'end', value: string) => void; onNormalize: () => void }) => ReactNode>(SusunModule, 'ScaleRangeEditor');
  const panel = render(createElement(Panel, {
    question: { key: 'q', options: Array.from({ length: 10 }, (_, index) => ({ key: `o${index}`, label: '', value: index })) },
    questionIndex: 0,
    onRangeChange: () => undefined,
    onEndpointLabelChange: () => undefined,
    onNormalize: () => undefined,
  }), '/creator/surveys/s_demo1/susun');
  assert.match(panel, />9</, 'rentang 0 berakhir maksimal di 9');
  assert.doesNotMatch(panel, />10</, 'rentang 0 tidak menawarkan titik kesebelas');
});

test('skala lama tidak menggandakan label angka, tetapi tetap menamai setiap pilihan', () => {
  const options = [{ id: 'a', label: '5', value: 5 }, { id: 'b', label: 'Cukup baik', value: 4 }, { id: 'c', label: '3', value: 3 }];
  for (const interactive of [true, false]) {
    const html = render(createElement(QuestionChoiceOptions, { type: 'likert', name: 'legacy-scale', options, interactive }), '/p/token');
    assert.equal((html.match(/>5<\/span>/g) ?? []).length, 1);
    assert.equal((html.match(/>3<\/span>/g) ?? []).length, 1);
    assert.match(html, />Cukup baik<\/span>/);
    if (interactive) {
      assert.match(html, /aria-label="5"/);
      assert.match(html, /aria-label="4, Cukup baik"/);
      assert.match(html, /aria-label="3"/);
    }
  }

  const editor = render(createElement(SusunModule.ScaleRangeEditor, {
    question: { key: 'legacy-scale', options: options.map(({ id, label, value }) => ({ key: id, label: id === 'b' ? '4' : label, value })) },
    questionIndex: 0, onRangeChange() {}, onEndpointLabelChange() {}, onNormalize() {},
  }), '/creator');
  assert.doesNotMatch(editor, /<textarea[^>]*>[35]<\/textarea>/);
  assert.doesNotMatch(editor, /Label titik tengah dari versi sebelumnya/);
});

test('CFB-03: tombol tambah Skala, Pilihan, dan Isian memakai varian primer yang konsisten', async (t) => {
  await hydrateSusun(t.mock);
  const html = render(createElement(SusunPage, { id: 's_demo1' }), '/creator/surveys/s_demo1/susun');
  const row = /<div role="group" aria-label="Tambah pertanyaan"[^>]*>[\s\S]*?<\/div>/.exec(html)?.[0];
  assert.ok(row, 'ketiga tipe dikelompokkan dengan nama aksesibel');
  assert.doesNotMatch(row, /Tambah pertanyaan:/, 'judul tidak ditampilkan lagi');
  assert.equal((row.match(/data-variant="default"/g) ?? []).length, 3, 'ketiga tipe memakai tombol primer proyek');
  assert.doesNotMatch(row, /data-variant="ghost"|data-variant="outline"/);
});

test('CFB-04: drag kartu dan bagian mengangkat item serta menggeser kartu lain dengan gerak yang bisa dikurangi', () => {
  const shift = member<(keys: string[], dragKey: string, overKey: string, key: string) => 'up' | 'down' | null>(SusunModule, 'dragShiftDirection');
  assert.equal(typeof shift, 'function', 'helper arah geser drag harus tersedia');
  if (typeof shift === 'function') {
    const keys = ['a', 'b', 'c', 'd'];
    assert.equal(shift(keys, 'b', 'd', 'c'), 'up');
    assert.equal(shift(keys, 'd', 'a', 'b'), 'down');
    assert.equal(shift(keys, 'b', 'd', 'b'), null);
  }
  const susun = source('src/screens/CreatorSusun.tsx');
  assert.match(susun, /motion-safe:scale-\[1\.01\]/);
  assert.match(susun, /shadow-overlay/);
  assert.match(susun, /motion-safe:-translate-y-4|motion-safe:translate-y-4/);
  assert.match(susun, /transition-\[transform,box-shadow,border-color\]/);
  assert.match(susun, /Naikkan pertanyaan/);
});

test('CFB-06-11: Bagikan memakai ikon di kotak tautan dan menghapus aksi serta catatan lama', async (t) => {
  const linkRow: PublicLink = { id: 'pl_cfb', survey_id: 's_cfb_share', version_id: 'v_cfb_share', token: '', url: '', label: 'Tautan umum', status: 'active', expires_at: null };
  await hydrate(t.mock, {
    surveys: [survey('s_cfb_share', { status: 'published', current_version_id: 'v_cfb_share' })],
    versions: [version('v_cfb_share', 's_cfb_share', { status: 'published', published_at: '2026-11-03T03:00:00Z' })],
    publicLinks: [linkRow],
  });
  const html = render(createElement(SharePage, { id: 's_cfb_share' }), '/creator/surveys/s_cfb_share/share');
  assert.match(html, /aria-label="Salin tautan"/);
  assert.match(html, /aria-label="Ganti tautan"/);
  assert.equal((html.match(/size-11/g) ?? []).length >= 2, true, 'kedua aksi memakai target ikon 44px');
  assert.doesNotMatch(html, /Buka sebagai responden/);
  assert.doesNotMatch(html, /Ganti tautan hanya bila tautan lama bocor/);
  assert.doesNotMatch(html, /Kode untuk mengisi tidak sama dengan ID peserta/);
  const dataSource = source('src/screens/CreatorData.tsx');
  assert.match(dataSource, /TooltipContent>\{label\}<\/TooltipContent>/, 'ikon memakai tooltip dengan nama yang sama');
  assert.match(dataSource, /title="Ganti tautan umum\?"/, 'dialog konfirmasi ganti tautan tetap ada');
});

test('CFB-12-17: Hasil memakai ikon ekspor, kartu individual ringkas, banner awam, dan chip versi bertone', async (t) => {
  await hydrateSusun(t.mock);
  const chrome = render(createElement(SurveyWorkspaceChrome, { id: 's_demo1', activeTab: 'results' }), '/creator/surveys/s_demo1/results');
  assert.match(chrome, /bg-success-soft text-success-text/);
  assert.match(chrome, /bg-warning-soft text-analytic-text/);
  assert.match(chrome, /bg-success-fill/);
  assert.match(chrome, /bg-analytic-icon/);
  const dataSource = source('src/screens/CreatorData.tsx');
  assert.match(dataSource, /label=\{exportRequested \? 'CSV sudah diunduh' : 'Unduh CSV'\}/);
  assert.match(dataSource, /label="Unduh kodebook"/);
  assert.match(dataSource, /size="icon"/);
  assert.match(dataSource, /Muat jawaban untuk melihat isian setiap responden satu per satu\./);
  assert.doesNotMatch(dataSource, /Teks bebas dan jawaban individual memerlukan izin terpisah; aktivitas ekspor tercatat/);
  assert.doesNotMatch(dataSource, /Akses ini memerlukan izin membaca jawaban individual/);
  assert.match(dataSource, /Izin baca individual diperlukan/, 'penjelasan izin tetap tampil saat akses tidak dimiliki');
});

test('CFB-09: tabel undangan menampilkan tautan aktif dan fallback reissue untuk undangan lama', async (t) => {
  await hydrate(t.mock, {
    surveys: [survey('s_inv_link', { status: 'published', current_version_id: 'v_inv_link' })],
    versions: [version('v_inv_link', 's_inv_link', { status: 'published', published_at: '2026-11-03T03:00:00Z' })],
    assignments: [
      { id: 'asg_inv_new', survey_id: 's_inv_link', version_id: 'v_inv_link', label: 'Kelas A', participant_ref: 'P-01' },
      { id: 'asg_inv_old', survey_id: 's_inv_link', version_id: 'v_inv_link', label: 'Kelas B', participant_ref: 'P-02' },
    ],
    invitations: [
      { id: 'inv_new', assignment_id: 'asg_inv_new', survey_id: 's_inv_link', version_id: 'v_inv_link', code: 'UND-NEW', status: 'active', expires_at: null, used_at: null, revoked_at: null, token_hash: '', token: 'tok_inv_new' },
      { id: 'inv_old', assignment_id: 'asg_inv_old', survey_id: 's_inv_link', version_id: 'v_inv_link', code: 'UND-OLD', status: 'active', expires_at: null, used_at: null, revoked_at: null, token_hash: '' },
    ],
  });
  const html = render(createElement(SharePage, { id: 's_inv_link' }), '/creator/surveys/s_inv_link/share');
  assert.match(html, /Tautan undangan/);
  assert.doesNotMatch(html, /Kode undangan/);
  assert.match(html, /\/s\/tok_inv_new/, 'tautan undangan aktif tampil di kolom pertama');
  assert.match(html, /aria-label="Salin tautan undangan UND-NEW"/);
  assert.match(html, /Tautan tidak tersedia/);
  assert.match(html, /aria-label="Buat ulang tautan undangan UND-OLD"/);
  assert.match(source('src/screens/CreatorData.tsx'), /reissueInvitation/);
});

test('CFB-10: undangan yang mati karena arsip menyebut alasannya dan bisa diterbitkan ulang', async (t) => {
  const invitation = { survey_id: 's_inv_arsip', version_id: 'v_inv_1', expires_at: null, used_at: null, revoked_at: null, token_hash: '' };
  const revokedAt = '2026-11-20T03:00:00Z';
  await hydrate(t.mock, {
    surveys: [survey('s_inv_arsip', { status: 'published', current_version_id: 'v_inv_2' })],
    versions: [
      version('v_inv_1', 's_inv_arsip', { status: 'closed', published_at: '2026-11-03T03:00:00Z' }),
      version('v_inv_2', 's_inv_arsip', { number: 2, status: 'published', published_at: '2026-11-21T03:00:00Z' }),
    ],
    assignments: ['arsip', 'cabut', 'pakai'].map((name) => ({ id: `asg_${name}`, survey_id: 's_inv_arsip', version_id: 'v_inv_1', label: name, participant_ref: name })),
    invitations: [
      { ...invitation, id: 'inv_ganti', assignment_id: 'asg_cabut', code: 'UND-GANTI', status: 'active', token: 'tok_ganti' },
      { ...invitation, id: 'inv_arsip', assignment_id: 'asg_arsip', code: 'UND-ARSIP', status: 'revoked', revoked_at: revokedAt, revoked_reason: 'survey_archived' },
      { ...invitation, id: 'inv_cabut', assignment_id: 'asg_cabut', code: 'UND-CABUT', status: 'revoked', revoked_at: revokedAt, revoked_reason: null },
      { ...invitation, id: 'inv_pakai', assignment_id: 'asg_pakai', code: 'UND-PAKAI', status: 'used', used_at: revokedAt },
    ],
  });
  const html = render(createElement(SharePage, { id: 's_inv_arsip' }), '/creator/surveys/s_inv_arsip/share');
  assert.match(html, /Tidak aktif<\/[^>]+>(<[^>]+>)*Survei diarsipkan/);
  assert.match(html, /aria-label="Terbitkan ulang undangan UND-ARSIP"/);
  assert.doesNotMatch(html, /Terbitkan ulang undangan UND-(CABUT|PAKAI|GANTI)/, 'yang sudah diganti atau terpakai tidak ditawarkan');
});

test('CFB-11: tabel undangan muat tanpa digeser dan tetap memuat penerima, email, serta tanggalnya', async (t) => {
  const base = { survey_id: 's_inv_lebar', version_id: 'v_inv_lebar', expires_at: null, used_at: null, revoked_at: null, token_hash: '' };
  await hydrate(t.mock, {
    surveys: [survey('s_inv_lebar', { status: 'published', current_version_id: 'v_inv_lebar' })],
    versions: [version('v_inv_lebar', 's_inv_lebar', { status: 'published', published_at: '2026-11-03T03:00:00Z' })],
    assignments: ['pakai', 'cabut'].map((name) => ({ id: `asg_${name}`, survey_id: 's_inv_lebar', version_id: 'v_inv_lebar', label: `Kelas ${name}`, participant_ref: name })),
    invitations: [
      { ...base, id: 'inv_pakai', assignment_id: 'asg_pakai', code: 'UND-PAKAI', status: 'used', used_at: '2026-11-05T03:00:00Z', recipient_email: 'kelas@contoh.test', email_status: 'sent' },
      { ...base, id: 'inv_cabut', assignment_id: 'asg_cabut', code: 'UND-CABUT', status: 'revoked', revoked_at: '2026-11-06T03:00:00Z', revoked_reason: null },
    ],
  });
  const html = render(createElement(SharePage, { id: 's_inv_lebar' }), '/creator/surveys/s_inv_lebar/share');
  const table = /<table[^>]*>(?:(?!<\/table>)[\s\S])*Daftar undangan khusus survei[\s\S]*?<\/table>/.exec(html)?.[0] ?? '';

  // Di bawah 672 px baris menjadi kartu; garis tepi memakai 2 px, jadi tabel paling banyak 670 px tidak pernah perlu digeser.
  const minimum = Number(/--table-min-width:(\d+)px/.exec(table)?.[1]);
  assert.match(table, /table-fixed/, 'lebar kolom mengikuti ukuran yang ditetapkan, bukan isi terpanjang');
  assert.ok(minimum <= 670, `lebar minimum tabel ${minimum} px harus muat di wadah tersempit`);
  const widths = [...table.matchAll(/<col(?: style="width:(\d+)px")?\/?>/g)].map((match) => Number(match[1]));
  assert.ok(widths.at(-1)! >= 136, 'kolom Aksi cukup untuk tombol "Terbitkan ulang" beserta jarak tepinya');

  const text = table.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const part of ['Kelas pakai', 'kelas@contoh.test Email Terkirim', 'Kelas cabut']) assert.ok(text.includes(part), `"${part}" tetap tampil`);
  assert.match(text, /Dipakai 5 Nov 2026 10[.:]00 WIB/, 'waktu undangan dipakai tetap tampil');
  assert.match(text, /Dicabut 6 Nov 2026 10[.:]00 WIB/, 'waktu undangan dicabut tetap tampil');
});

test('dialog terbit menampilkan tautan yang masih aktif dan tidak menyuruh menggantinya', async (t) => {
  const publicLink = (extra: Partial<PublicLink>): PublicLink => ({
    id: 'pl_terbit', survey_id: 's_terbit', version_id: 'v_terbit2', label: 'Umum', status: 'active', closed_reason: null, expires_at: null, ...extra,
  } as PublicLink);
  const result = async (links: PublicLink[], freshToken = '') => {
    await hydrate(t.mock, {
      surveys: [survey('s_terbit', { status: 'published', current_version_id: 'v_terbit2' })],
      versions: [
        version('v_terbit1', 's_terbit', { number: 1, status: 'closed', published_at: '2026-11-03T03:00:00Z' }),
        version('v_terbit2', 's_terbit', { number: 2, status: 'published', published_at: '2026-11-04T03:00:00Z' }),
      ],
      publicLinks: links,
    });
    return render(createElement(WorkspaceModule.PublishedLinkResult, { id: 's_terbit', freshToken }), '/creator/surveys/s_terbit/susun');
  };
  const republished = await result([publicLink({ token: 'pl_lama' })]);
  assert.match(republished, /aria-label="Tautan responden"[^>]*value="\/s\/pl_lama"|value="\/s\/pl_lama"[^>]*aria-label="Tautan responden"/);
  assert.match(republished, /Bagikan tautan responden berikut/);

  assert.match(await result([publicLink({})], 'pl_baru'), /value="\/s\/pl_baru"/);

  const hidden = await result([publicLink({})]);
  assert.match(hidden, /Tautan yang sudah Anda bagikan tetap berlaku/);
  assert.doesNotMatch(hidden, /tautan responden berikut|[Tt]oken|menerbitkan token|ganti/);

  const none = await result([publicLink({ status: 'revoked', token: 'pl_mati' })]);
  assert.doesNotMatch(none, /pl_mati|tetap berlaku/);
  assert.match(none, /Belum ada tautan umum yang aktif/);
});

test('CFB-05: chrome sticky memakai lebar dan padding yang sama dengan konten workspace', async (t) => {
  await hydrateSusun(t.mock);
  const html = render(createElement(SurveyWorkspaceChrome, { id: 's_demo1', activeTab: 'share' }), '/creator/surveys/s_demo1/share');
  assert.match(html, /data-survey-workspace="chrome" class="sticky top-0 z-20 bg-canvas[ "]/);
  assert.doesNotMatch(html, /data-survey-workspace="chrome"[^>]*-mx-4/);
  assert.doesNotMatch(html, /<div class="mx-auto max-w-6xl">/, 'tidak ada kanvas chrome kedua yang berbeda dari konten');
});
