import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime.js';
import { PathnameContext, SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime.js';
import { CreatorListPage, surveyNeverPublished } from '../../src/screens/CreatorCore.tsx';
import { draftProblems, PreviewCanvas } from '../../src/screens/creator-workspace.tsx';
import { HistoryPage, ResultsPage, SettingsPage, SharePage, exportContextErrors } from '../../src/screens/CreatorData.tsx';
import { deleteFocusTarget, nonSequentialOptionValues, OptionSequenceNotice, payloadFor as susunPayloadFor, sectionNameConflict, SusunPage, typeChangeDropsOptions, unusedSectionKey, versionChipsFor, withPositionalValues, withQuestionType } from '../../src/screens/CreatorSusun.tsx';
import * as SusunModule from '../../src/screens/CreatorSusun.tsx';
import { accountColumns } from '../../src/screens/admin/account-list.tsx';
import { AdminAccountsPage } from '../../src/screens/admin/AdminAccounts.tsx';
import { AdminAuditPage } from '../../src/screens/admin/AdminAudit.tsx';
import { AdminIntegrationPage } from '../../src/screens/admin/AdminIntegration.tsx';
import { AdminRequestsPage } from '../../src/screens/admin/AdminRequests.tsx';
import { grantColumns } from '../../src/screens/admin/grants-editor.tsx';
import { AdminOrgPage } from '../../src/screens/Org.tsx';
import { AdminOrgMembersPage } from '../../src/screens/OrgMembers.tsx';
import { DataTable } from '../../src/components/data-table.tsx';
import { TooltipProvider } from '../../src/components/ui/tooltip.tsx';
import { ToastProvider } from '../../src/components/Toast.tsx';
import * as store from '../../src/lib/store.ts';
import { SURVEY_FIELD_LIMIT as CLIENT_SURVEY_FIELD_LIMIT } from '../../src/lib/survey-field-limits.ts';
import { SURVEY_FIELD_LIMIT as SERVER_SURVEY_FIELD_LIMIT } from '../survey-field-limits.ts';
import { ApiError, type BootstrapData, type DataRequest } from '../../src/lib/api.ts';
import type { AccessGrant, Account, OrgAuditRow, OrgInvitation, OrgMember, OrgProfile, PublicLink, Survey, SurveyVersion } from '../../src/lib/types.ts';
import { safeLoginNext } from '../../src/lib/routes.ts';
import { countDirtyGrantDrafts, mergeGrantDrafts, newGrantScopeProblem, serverGrantPermissions } from '../../src/lib/grant-drafts.ts';
import { crossBorderTransferText, effectiveGrantAccess, isCrossOrgGrant } from '../../src/lib/access-insights.ts';
import { applyGeneratedQuestionCodes, generatedQuestionCodeMap } from '../../src/lib/editor-sync.ts';
import { createSerialSaver } from '../../src/lib/serial-saver.ts';
import { absoluteRespondentUrl, parseStoredPublicLinkToken, readPublicLinkToken, rememberPublicLinkToken, resolvePublicLinkTokenLinkId } from '../../src/lib/public-link-token.ts';
import { publicLinkEffectiveState } from '../../src/lib/public-links.ts';
import { surveys, versions, questions as fixtureQuestions, options as fixtureOptions } from '../../src/lib/fixtures/surveys.ts';
import { SurveySectionHeader, sectionDisplayName } from '../../src/components/survey-render.tsx';
import { RichText } from '../../src/components/RichText.tsx';
import { Button } from '../../src/components/ui/button.tsx';
import { SidebarProvider, SidebarTrigger } from '../../src/components/ui/sidebar.tsx';

const unexpectedNavigation = () => { throw new Error('Render tidak boleh melakukan navigasi'); };
const router = {
  back: unexpectedNavigation, forward: unexpectedNavigation, refresh: unexpectedNavigation,
  hmrRefresh: unexpectedNavigation, push: unexpectedNavigation, replace: unexpectedNavigation,
  prefetch: unexpectedNavigation, bfcacheId: 'test',
};

function render(node: ReactNode, pathname: string): string {
  return renderToStaticMarkup(
    createElement(AppRouterContext.Provider, { value: router },
      createElement(PathnameContext.Provider, { value: pathname },
        createElement(SearchParamsContext.Provider, { value: new URLSearchParams() },
          createElement(ToastProvider, null, node)))),
  );
}

/* Salinan dibuat saat impor, sebelum hydrate mengganti isi array fixture. */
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
const SUPER_ADMIN = {
  id: 'u_super', display_name: 'Super Admin', email: 'admin@svara.local',
  role: 'super_admin', status: 'active', organization_id: null,
} as const satisfies Account & { email: string };

function survey(id: string, overrides: Partial<Survey> = {}): Survey {
  return { ...baseSurvey, id, owner_id: OWNER.id, title: `Survei ${id}`, ...overrides };
}

function version(id: string, surveyId: string, overrides: Partial<SurveyVersion> = {}): SurveyVersion {
  return { ...baseVersion, id, survey_id: surveyId, question_ids: [], ...overrides };
}

async function hydrate(mock: TestContext['mock'], data: Partial<BootstrapData>): Promise<void> {
  const payload: BootstrapData = {
    account: OWNER, surveys: [], versions: [], profiles: [], notices: [], surveyProfiles: {}, questions: [], options: [],
    invitations: [], publicLinks: [], assignments: [], settings: {}, grants: [], accounts: [], organizations: [],
    auditLogs: [], integrationEvents: [], dataRequests: [], serverTime: '2026-11-21T00:00:00Z',
    ...data,
  };
  mock.method(globalThis, 'fetch', async () => Response.json({ data: payload }));
  await store.refreshBootstrap();
}

function failFetch(mock: TestContext['mock']): void {
  mock.method(globalThis, 'fetch', async () => { throw new TypeError('fetch failed'); });
}

/** Elemen pertama yang teksnya persis `label`, beserta nama tag dan atributnya. */
function control(html: string, label: string): { tag: string; attrs: string } {
  const match = new RegExp(`<(a|span|button)\\b([^>]*)>\\s*${label}\\s*</\\1>`).exec(html);
  assert.ok(match, `Kontrol "${label}" harus dirender`);
  return { tag: match[1]!, attrs: match[2]! };
}

function row(html: string, text: string): string {
  const match = [...html.matchAll(/<(tr|li)\b[^>]*>[\s\S]*?<\/\1>/g)].find(([markup]) => markup.includes(text));
  assert.ok(match, `Baris dengan ${text} harus dirender`);
  return match[0];
}

/** Semua tag input/textarea yang memakai aria-label persis sama. */
function inputTags(html: string, ariaLabel: string): string[] {
  const needle = `aria-label="${ariaLabel}"`;
  const tags: string[] = [];
  let position = html.indexOf(needle);
  while (position >= 0) {
    const start = html.lastIndexOf('<', position);
    const end = html.indexOf('>', position);
    if (start >= 0 && end > start) tags.push(html.slice(start, end + 1));
    position = html.indexOf(needle, position + needle.length);
  }
  return tags;
}

const ISO_DATE = /\d{4}-\d{2}-\d{2}/;

test('GAP-7A: batas isian server dan klien tetap identik', () => {
  assert.deepStrictEqual(SERVER_SURVEY_FIELD_LIMIT, CLIENT_SURVEY_FIELD_LIMIT);
});

test('GAP-7B: file server non-tes tidak mengimpor dari src', () => {
  const serverToSrcReference = /['"](?:\.\.\/)+src\//;
  const offenders: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'test') walk(path);
      } else if (/\.(?:ts|mts|js|mjs)$/.test(entry.name) && serverToSrcReference.test(readFileSync(path, 'utf8'))) {
        offenders.push(path);
      }
    }
  };
  walk(join(process.cwd(), 'server'));
  assert.deepEqual(offenders, []);
});

/* ---------- UIX-18: organisasi (dijalankan pertama agar store organisasi masih kosong) ---------- */

const ORG_EMPTY_COPY = /Belum ada anggota|Belum ada kode undangan|Belum ada aktivitas organisasi|Profil organisasi belum dimuat/;

const ORG_PROFILE: OrgProfile = {
  id: 'org_smk', organization_name: 'SMK Contoh', organization_type: 'school',
  policy_url: 'https://contoh.test/privasi', terms_url: 'https://contoh.test/ketentuan',
  retention_days: 365, data_request_contact: 'dpo@contoh.test', cross_border_transfer: null, notice_version: '1.0',
};
const ORG_MEMBERS: OrgMember[] = [
  { id: 'u_anggota', email: 'anggota@contoh.test', display_name: 'Anggota Creator', role: 'creator', status: 'active', created_at: '2026-11-01T01:00:00Z' },
  { id: 'u_orgadmin', email: 'orgadmin@contoh.test', display_name: 'Admin Sekolah', role: 'org_admin', status: 'suspended', created_at: '2026-11-01T01:00:00Z' },
];
const ORG_INVITATIONS: OrgInvitation[] = [
  { id: 'oi_1', organization_id: 'org_smk', code: 'ORG-KODE-1', created_at: '2026-11-10T02:00:00Z', expires_at: '2026-11-24T02:00:00Z', revoked_at: null, used_at: null, used_by: null, status: 'active' },
];
const ORG_AUDIT: OrgAuditRow[] = [
  { id: 'oa_1', at: '2026-11-12T03:00:00Z', actor: 'Admin Sekolah', action: 'Ubah profil', object: 'org_smk', outcome: 'berhasil' },
];

function orgFetch(mock: TestContext['mock']): void {
  mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('/org/profile')) {
      return Response.json({
        data: {
          source: 'organization',
          profile: ORG_PROFILE,
          notices: [
            { version: '1.0', effective_date: '2026-01-01' },
            { version: '1.1', effective_date: '2026-06-01' },
          ],
        },
      });
    }
    if (url.includes('/org/members')) return Response.json({ data: { members: ORG_MEMBERS } });
    if (url.includes('/org/invitations')) return Response.json({ data: { invitations: ORG_INVITATIONS, ttl_days: 21 } });
    if (url.includes('/org/audit')) return Response.json({ data: { rows: ORG_AUDIT } });
    throw new Error(`Permintaan tak terduga: ${url}`);
  });
}

const renderOrg = () => render(createElement(AdminOrgPage), '/admin/org');
// Manajemen anggota/undangan pindah ke halaman anggota khusus; dashboard hanya profil + audit.
const renderOrgMembers = () => render(createElement(AdminOrgMembersPage), '/admin/org/anggota');

test('UIX-18: halaman organisasi yang masih memuat tidak tampil sebagai organisasi kosong', () => {
  const html = renderOrg();
  assert.doesNotMatch(html, ORG_EMPTY_COPY, 'Keadaan memuat tidak boleh merender daftar kosong');
  assert.match(html, /Memuat data organisasi/);
});

test('UIX-18: galat memuat organisasi menampilkan pesan galat dan Coba lagi, bukan daftar kosong', async (t) => {
  failFetch(t.mock);
  await store.loadOrgWorkspace();

  const html = renderOrg();
  assert.match(html, /Data organisasi gagal dimuat/);
  assert.match(html, /Server tidak dapat dijangkau/);
  assert.match(html, /<button\b[^>]*>Coba lagi<\/button>/);
  assert.doesNotMatch(html, ORG_EMPTY_COPY, 'Galat tidak boleh dirender bersama keadaan kosong');
  assert.doesNotMatch(html, /Simpan profil/);
});

test('UIX-18/UIX-20: Coba lagi yang berhasil memulihkan data dan peran anggota memakai label manusiawi', async (t) => {
  orgFetch(t.mock);
  await store.loadOrgWorkspace();

  const html = renderOrg();
  assert.doesNotMatch(html, /gagal dimuat/);
  assert.match(html, /Simpan profil/);
  assert.match(html, /Belum diputuskan/, 'cross_border_transfer null tidak boleh tampil sebagai Tidak');
  const membersHtml = renderOrgMembers();
  assert.match(row(membersHtml, 'Anggota Creator'), />Pembuat survei<\/div><\/td>/);
  assert.match(row(membersHtml, 'Admin Sekolah'), />Admin organisasi<\/div><\/td>/);
  assert.match(row(membersHtml, 'Admin Sekolah'), /Dinonaktifkan/);
  assert.doesNotMatch(membersHtml, />(creator|org_admin|super_admin)<\/(?:div|td)>/, 'Enum peran mentah tidak boleh tampil');
  assert.doesNotMatch(html, ORG_EMPTY_COPY);
});

test('UIX-26: masa berlaku undangan mengikuti ttl_days server, bukan angka hardcoded', async (t) => {
  orgFetch(t.mock);
  await store.loadOrgWorkspace();

  const html = renderOrgMembers();
  assert.match(html, /Setiap kode berlaku 21 hari/, 'Copy masa berlaku harus membaca ttl_days dari server');
  assert.doesNotMatch(html, /berlaku 14 hari/, 'Angka hardcoded lama tidak boleh tersisa');
});

test('UIX-26: pemilih versi notice menampilkan versi terpasang dan kode undangan aktif dapat disalin', async (t) => {
  orgFetch(t.mock);
  await store.loadOrgWorkspace();

  const html = renderOrg();
  // Nilai terpilih Radix baru terisi setelah hydration; di SSR cukup field dan trigger-nya yang terkunci.
  assert.match(html, /<label\b[^>]*>Versi pemberitahuan responden<\/label>/, 'Field versi pemberitahuan harus dirender dari katalog notice');
  assert.match(html, /aria-label="Versi pemberitahuan responden"/, 'Trigger pemilih versi pemberitahuan harus bernama');
  assert.match(renderOrgMembers(), /aria-label="Salin kode undangan ORG-KODE-1"/, 'Kode aktif menawarkan tombol salin di halaman anggota');
  assert.match(html, /meminta konfirmasi/, 'Hint retensi memperingatkan konsekuensi perpendekan');
  assert.doesNotMatch(html, /Kontak permintaan data tidak boleh kosong/, 'Copy validasi lama yang tidak akurat harus hilang');
});

test('UIX-18: respons organisasi yang tiba setelah layar dilepas tidak membalik UI ke galat', async (t) => {
  const pending: Array<PromiseWithResolvers<Response>> = [];
  t.mock.method(globalThis, 'fetch', () => {
    const deferred = Promise.withResolvers<Response>();
    pending.push(deferred);
    return deferred.promise;
  });

  const request = store.loadOrgWorkspace();
  store.cancelOrgWorkspaceLoad();
  for (const deferred of pending) deferred.reject(new TypeError('aborted'));
  await request;

  assert.doesNotMatch(renderOrg(), /gagal dimuat/);
});

/* ---------- UIX-18 / UIX-20: permintaan data admin ---------- */

const REQUEST_EMPTY_COPY = /Belum ada permintaan data/;
const renderRequests = () => render(createElement(AdminRequestsPage), '/admin/requests');

test('UIX-18: galat memuat permintaan data menampilkan Coba lagi tanpa keadaan kosong', async (t) => {
  failFetch(t.mock);
  await store.loadDataRequests();

  const html = renderRequests();
  assert.match(html, /Daftar permintaan gagal dimuat/);
  assert.match(html, /<button\b[^>]*>Coba lagi<\/button>/);
  assert.doesNotMatch(html, REQUEST_EMPTY_COPY, 'Galat tidak boleh dirender bersama keadaan kosong');
});

test('UIX-18/UIX-20: permintaan data berhasil dimuat memakai label jenis dan status', async (t) => {
  const request: DataRequest = {
    id: 'dr_hapus', type: 'deletion', contact: 'pemohon@contoh.test', note: null, status: 'in_progress',
    outcome_note: null, handled_by: null, created_at: '2026-11-15T04:00:00Z', updated_at: '2026-11-15T04:00:00Z',
  };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [request] }));
  await store.loadDataRequests();

  const html = renderRequests();
  assert.doesNotMatch(html, /gagal dimuat/);
  assert.doesNotMatch(html, REQUEST_EMPTY_COPY);
  const item = row(html, 'pemohon@contoh.test');
  assert.match(item, />Penghapusan data</, 'Jenis permintaan tampil sebagai label manusiawi');
  assert.match(item, />Diproses</, 'Status permintaan tampil sebagai label manusiawi');
  assert.doesNotMatch(item, />\s*(?:deletion|in_progress)\s*</, 'Enum jenis/status mentah tidak boleh tampil');
  assert.doesNotMatch(item, ISO_DATE);
});

test('UIX-18: daftar permintaan yang benar-benar kosong tetap menampilkan keadaan kosong', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [] }));
  await store.loadDataRequests();

  const html = renderRequests();
  assert.match(html, REQUEST_EMPTY_COPY);
  assert.doesNotMatch(html, /gagal dimuat|Coba lagi/);
});

/* ---------- UIX-05 ---------- */

/* ---------- UIX-17 ---------- */

test('UIX-17: survei tanpa versi terbit menampilkan keadaan kosong, bukan selector kosong atau banner ekspor', async (t) => {
  await hydrate(t.mock, { surveys: [survey('s_tanpa_versi', { status: 'draft', current_version_id: null })] });

  const html = render(createElement(ResultsPage, { id: 's_tanpa_versi' }), '/creator/surveys/s_tanpa_versi/results');
  assert.doesNotMatch(html, /id="pilih-versi"/, 'Selector versi tanpa opsi tidak boleh dirender');
  assert.doesNotMatch(html, /Ekspor diizinkan/, 'Banner ekspor tidak boleh bertentangan dengan tombol nonaktif');
  assert.doesNotMatch(html, /Unduh CSV/);
  assert.match(html, /Belum ada versi diterbitkan/);
  const next = control(html, 'Lanjut ke Susun');
  assert.equal(next.tag, 'a');
  assert.match(next.attrs, /href="\/creator\/surveys\/s_tanpa_versi\/susun"/);
});

/* ---------- BR-11 ---------- */

test('BR-11: pemilik yang sudah keluar organisasi tidak mendapat permukaan kelola', async (t) => {
  const orgSurvey = survey('s_org_lama', { organization_id: 'org_smk' });
  const ownerSession = {
    id: OWNER.id,
    name: OWNER.display_name,
    email: OWNER.email,
    role: 'creator' as const,
    serverRole: 'creator' as const,
    organizationId: null,
  };
  assert.equal(store.canManageAs(ownerSession, orgSurvey), false, 'pemilik lintas organisasi tidak lagi mengelola');
  assert.equal(store.canManageAs({ ...ownerSession, organizationId: 'org_smk' }, orgSurvey), true, 'anggota organisasi survei tetap mengelola');
  assert.equal(store.canManageAs(ownerSession, survey('s_personal', { organization_id: null })), true, 'survei individual tetap dikelola pemiliknya');

  await hydrate(t.mock, {
    account: { ...OWNER, organization_id: null },
    surveys: [orgSurvey],
    versions: [version('v_org_lama_1', orgSurvey.id)],
  });
  const html = render(createElement(SusunPage, { id: orgSurvey.id }), `/creator/surveys/${orgSurvey.id}/susun`);
  assert.match(html, /Akses hanya baca/);
  assert.match(html, new RegExp(`href="/creator/surveys/${orgSurvey.id}/results"`));
  assert.doesNotMatch(html, /Terbitkan|Bagikan|Pengaturan/, 'bekas anggota tidak melihat aksi yang pasti ditolak server');
});

/* ---------- UIX-19 ---------- */

test('UIX-19: tautan di log audit dan integrasi super admin tidak menuju rute creator', async (t) => {
  await hydrate(t.mock, { account: SUPER_ADMIN });
  for (const [page, pathname] of [[AdminAuditPage, '/admin/audit'], [AdminIntegrationPage, '/admin/integration']] as const) {
    const html = render(createElement(page), pathname);
    assert.doesNotMatch(html, /href="\/creator/, `${pathname} tidak boleh menautkan rute creator yang ditolak untuk super admin`);
    assert.match(html, /href="\/admin"/, `${pathname} menautkan ringkasan operasional admin`);
  }
});

/* ---------- UIX-20 ---------- */

test('UIX-20: pemilih peran akun memakai label manusiawi, bukan enum mentah', async (t) => {
  await hydrate(t.mock, {
    account: SUPER_ADMIN,
    accounts: [
      SUPER_ADMIN,
      // Akun personal (tanpa organisasi) dirender langsung di halaman; anggota organisasi berada di dalam drawer.
      { id: 'u_creator', display_name: 'Creator Lapangan', role: 'creator', status: 'active', organization_id: null },
      { id: 'u_admin_org', display_name: 'Admin Sekolah', role: 'org_admin', status: 'suspended', organization_id: 'org_smk' },
    ],
  });

  const html = render(createElement(AdminAccountsPage), '/admin/accounts');
  // Radix Select merender pilihan di portal, tetapi trigger memakai `items` sehingga label terpilih
  // muncul di HTML server sebagai teks tombol.
  const page = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const label of ['Creator', 'Admin organisasi', 'Super admin']) {
    assert.ok(page.includes(label), `Opsi peran "${label}" harus tersedia`);
  }
  for (const value of ['creator', 'org_admin', 'super_admin']) {
    assert.equal(new RegExp(`>\\s*${value}\\s*<`).test(html), false, `Enum peran mentah "${value}" tidak boleh tampil`);
  }
  for (const name of ['Super Admin', 'Creator Lapangan', 'Admin Sekolah']) {
    assert.match(html, new RegExp(`aria-label="Peran ${name}"`), `Pemilih peran ${name} punya label aksesibel`);
  }
});

const AccountDataTable = DataTable<Account, unknown>;

test('UIX-20: anggota creator organisasi punya aksi keluar organisasi yang bernama aksesibel', () => {
  const creator: Account = {
    id: 'u_creator_org', display_name: 'Creator Organisasi', role: 'creator', status: 'active', organization_id: 'org_smk',
  };
  const orgAdmin: Account = {
    id: 'u_orgadmin', display_name: 'Admin Sekolah', role: 'org_admin', status: 'active', organization_id: 'org_smk',
  };
  const columns = accountColumns({
    organizations: [{ id: 'org_smk', name: 'SMK Contoh', organization_type: 'school' }],
    grantCounts: {},
    sessionId: 'u_super',
    accountBusy: null,
    mutationsBlocked: false,
    onChangeRole: () => undefined,
    onChangeOrganization: () => undefined,
    onToggleStatus: () => undefined,
    includeOrganization: false,
    onRemoveOrganization: () => undefined,
  });

  const html = render(createElement(TooltipProvider, null,
    createElement(AccountDataTable, {
      columns,
      data: [creator, orgAdmin],
      caption: 'Anggota organisasi uji',
      emptyMessage: 'Tidak ada anggota',
      compact: true,
    })), '/admin/accounts');

  assert.match(html, /aria-label="Keluarkan Creator Organisasi dari organisasi"/);
  assert.doesNotMatch(html, /aria-label="Keluarkan Admin Sekolah dari organisasi"/, 'org_admin tidak boleh dikeluarkan tanpa mengubah perannya dulu');
  assert.match(html, /aria-label="Nonaktifkan Creator Organisasi"/, 'aksi status anggota harus tetap tersedia');
});

test('UIX-20: daftar survei, undangan, dan riwayat versi memakai tanggal WIB, bukan ISO', async (t) => {
  await hydrate(t.mock, {
    surveys: [survey('s_tanggal', { status: 'published', updated_at: '2026-11-14T09:00:00Z', current_version_id: 'v_tanggal_2' })],
    versions: [
      version('v_tanggal_1', 's_tanggal', { number: 1, status: 'closed', published_at: '2026-11-03T03:00:00Z', closed_at: '2026-11-10T05:30:00Z' }),
      version('v_tanggal_2', 's_tanggal', { number: 2, status: 'published', published_at: '2026-11-10T05:30:00Z' }),
    ],
    assignments: [{ id: 'as_1', survey_id: 's_tanggal', version_id: 'v_tanggal_2', label: 'Kelas XI', participant_ref: 'P-01' }],
    invitations: [{
      id: 'inv_tanggal', assignment_id: 'as_1', survey_id: 's_tanggal', version_id: 'v_tanggal_2', code: 'UND-TANGGAL',
      status: 'used', expires_at: '2026-12-31T23:59:59.000Z', used_at: '2026-11-12T02:15:00Z', revoked_at: null, token_hash: '',
    }],
  });

  const list = row(render(createElement(CreatorListPage), '/creator'), 'Survei s_tanggal');
  assert.doesNotMatch(list, ISO_DATE, 'Daftar survei tidak boleh menampilkan tanggal ISO');
  assert.match(list, /14 Nov 2026/, 'sel daftar survei menumpuk tanggal di baris atas');
  assert.match(list, /16\.00 WIB/, 'sel daftar survei menumpuk jam di baris bawah');
  assert.doesNotMatch(list, /pukul 16/, 'sel daftar survei tidak lagi satu baris panjang');

  const share = render(createElement(SharePage, { id: 's_tanggal' }), '/creator/surveys/s_tanggal/share');
  assert.match(share, /type="date"/, 'pemilih tanggal memakai input date native browser');
  const localInputDate = (offsetDays: number) => {
    const date = new Date();
    date.setDate(date.getDate() + offsetDays);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  };
  assert.ok(share.includes(`value="${localInputDate(30)}"`), 'default kedaluwarsa adalah tanggal lokal 30 hari ke depan');
  assert.ok(share.includes(`min="${localInputDate(0)}"`), 'input kedaluwarsa menolak tanggal lampau');
  assert.ok(!share.includes('value="2026-12-31"'), 'default tidak boleh literal tetap');
  assert.match(share, /Ganti tautan/, 'satu tautan umum menawarkan aksi ganti tautan');
  const invitation = row(share, 'Kelas XI');
  assert.doesNotMatch(invitation, ISO_DATE, 'Tabel undangan tidak boleh menampilkan tanggal ISO');
  assert.match(invitation, /12 Nov 2026/, 'sel undangan menumpuk tanggal di baris atas');
  assert.match(invitation, /09\.15 WIB/, 'sel undangan menumpuk jam di baris bawah');
  // Batas waktu diisi tanggal saja; server menyimpannya sebagai akhir hari UTC. Tabel harus
  // menampilkan tanggal pilihan pengguna, bukan geseran WIB ke 1 Januari 2027.
  assert.match(invitation, /31 Desember 2026 \(akhir hari\)/, 'Batas waktu undangan harus tanggal yang dipilih');
  assert.doesNotMatch(invitation, /1 Januari 2027/, 'Batas waktu tidak boleh bergeser sehari karena konversi WIB');

  const history = render(createElement(HistoryPage, { id: 's_tanggal' }), '/creator/surveys/s_tanggal/history');
  assert.doesNotMatch(history, /Versi 2 berstatus draf|Contoh versi A dan B/, 'copy riwayat tidak mengklaim keadaan versi');
  const first = row(history, '>v1<');
  assert.doesNotMatch(first, ISO_DATE, 'Riwayat versi tidak boleh menampilkan tanggal ISO');
  assert.match(first, /3 November 2026 pukul 10\.00 WIB/);
  assert.match(first, /10 November 2026 pukul 12\.30 WIB/);
});

test('AUDIT-05: URL responden absolut dan token session tidak dirender pada SSR', async (t) => {
  const link: PublicLink = {
    id: 'pl_sharetoken', survey_id: 's_sharetoken', version_id: 'v_sharetoken_1', token: 'pl_hash_only',
    url: '/s/pl_hash_only', label: 'Tautan umum', status: 'active', expires_at: null,
  };
  await hydrate(t.mock, {
    surveys: [survey('s_sharetoken', { status: 'published', current_version_id: 'v_sharetoken_1' })],
    versions: [version('v_sharetoken_1', 's_sharetoken', { status: 'published', published_at: '2026-11-03T03:00:00Z' })],
    publicLinks: [link],
  });

  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const storage = new Map([['svara.public-link-token.s_sharetoken', 'tok_session']]);
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: { origin: 'https://creator.test' },
      sessionStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
      },
    },
  });
  try {
    assert.equal(absoluteRespondentUrl('tok_session'), 'https://creator.test/s/tok_session');
    const html = render(createElement(SharePage, { id: 's_sharetoken' }), '/creator/surveys/s_sharetoken/share');
    assert.doesNotMatch(html, /tok_session/, 'token sessionStorage tidak boleh dirender pada HTML SSR/awal hydration');
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('AUDIT-H2-02: Bagikan hanya menampilkan tautan umum kanonik, bukan daftar tautan per versi', async (t) => {
  const oldLink: PublicLink = {
    id: 'pl_lama', survey_id: 's_linkstatus', version_id: 'v_linkstatus_1', token: '',
    url: '', label: 'Tautan v1', status: 'closed', closed_reason: 'superseded', expires_at: null,
  };
  const latestLink: PublicLink = {
    ...oldLink, id: 'pl_terbaru', version_id: 'v_linkstatus_2', label: 'Tautan v2', status: 'active', closed_reason: null,
  };
  await hydrate(t.mock, {
    surveys: [survey('s_linkstatus', { status: 'published', current_version_id: 'v_linkstatus_2' })],
    versions: [
      version('v_linkstatus_1', 's_linkstatus', { number: 1, status: 'closed', published_at: '2026-11-01T01:00:00Z' }),
      version('v_linkstatus_2', 's_linkstatus', { number: 2, status: 'published', published_at: '2026-11-03T01:00:00Z' }),
    ],
    publicLinks: [oldLink, latestLink],
  });

  const html = render(createElement(SharePage, { id: 's_linkstatus' }), '/creator/surveys/s_linkstatus/share');
  assert.match(html, /Tautan umum/);
  assert.doesNotMatch(html, /Daftar tautan umum survei|Diarahkan ke versi terbit terbaru/, 'baris tautan lama tidak lagi dirender sebagai daftar per versi');

  await hydrate(t.mock, {
    surveys: [survey('s_linkstatus', { status: 'closed', current_version_id: 'v_linkstatus_1' })],
    versions: [version('v_linkstatus_1', 's_linkstatus', { number: 1, status: 'closed', published_at: '2026-11-01T01:00:00Z' })],
    publicLinks: [{ ...oldLink, closed_reason: 'closed' }],
  });
  const closedHtml = render(createElement(SharePage, { id: 's_linkstatus' }), '/creator/surveys/s_linkstatus/share');
  assert.match(closedHtml, /Tidak aktif/);

  for (const [status, reason] of [['closed', 'archived'], ['revoked', null], ['expired', null]] as const) {
    const state = publicLinkEffectiveState({
      link: { status, closed_reason: reason, expires_at: null },
      version: { id: 'v_linkstatus_1', status: 'closed', number: 1 },
      survey: { status: 'published', current_version_id: 'v_linkstatus_2' },
      latestPublishedVersion: { id: 'v_linkstatus_2', status: 'published', number: 2 },
    });
    assert.equal(state.active, false, `${status}/${reason}`);
    assert.equal(state.detail, 'Tautan nonaktif tidak menerima respons.');
  }
});

test('AUDIT-H3-01: token tautan umum hanya dipasang pada baris pemiliknya', () => {
  assert.equal(parseStoredPublicLinkToken(null), null);
  assert.equal(parseStoredPublicLinkToken(''), null);
  assert.deepEqual(
    parseStoredPublicLinkToken('pl_lawas'),
    { linkId: null, token: 'pl_lawas' },
    'string polos lawas tetap terbaca sebagai token tanpa id',
  );
  assert.deepEqual(
    parseStoredPublicLinkToken(JSON.stringify({ linkId: 'pl_baris_v2', token: 'pl_tokv2' })),
    { linkId: 'pl_baris_v2', token: 'pl_tokv2' },
  );
  assert.deepEqual(
    parseStoredPublicLinkToken(JSON.stringify({ linkId: null, token: 'pl_tokpublish' })),
    { linkId: null, token: 'pl_tokpublish' },
  );

  const rows = [
    { id: 'pl_baris_v1', version_id: 'v1' },
    { id: 'pl_baris_v2', version_id: 'v2' },
  ];
  assert.equal(
    resolvePublicLinkTokenLinkId({ linkId: 'pl_baris_v1', token: 'x' }, rows, 'v2'),
    'pl_baris_v1',
    'id yang cocok menang meskipun bukan baris versi terbaru',
  );
  assert.equal(resolvePublicLinkTokenLinkId({ linkId: 'pl_baris_v2', token: 'x' }, rows, 'v2'), 'pl_baris_v2');
  assert.equal(
    resolvePublicLinkTokenLinkId({ linkId: null, token: 'x' }, rows, 'v2'),
    'pl_baris_v2',
    'token tanpa id dipetakan ke baris versi terbit terbaru',
  );
  assert.equal(
    resolvePublicLinkTokenLinkId({ linkId: 'pl_hilang', token: 'x' }, rows, 'v2'),
    null,
    'id yang tidak ada di daftar tidak boleh dipaksakan ke baris lain',
  );
  assert.equal(resolvePublicLinkTokenLinkId({ linkId: null, token: 'x' }, rows, null), null);
  assert.equal(resolvePublicLinkTokenLinkId({ linkId: null, token: 'x' }, rows, 'v3'), null);
  assert.equal(resolvePublicLinkTokenLinkId(null, rows, 'v2'), null);

  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      sessionStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
      },
    },
  });
  try {
    rememberPublicLinkToken('s_round', 'pl_tokabc', 'pl_baris_abc');
    assert.deepEqual(readPublicLinkToken('s_round'), { linkId: 'pl_baris_abc', token: 'pl_tokabc' }, 'cetak ulang mengingat id baris');
    rememberPublicLinkToken('s_roundpublish', 'pl_tokpublish2');
    assert.deepEqual(readPublicLinkToken('s_roundpublish'), { linkId: null, token: 'pl_tokpublish2' }, 'publish menyimpan token tanpa id');
    storage.set('svara.public-link-token.s_legacy', 'pl_legacytok');
    assert.deepEqual(readPublicLinkToken('s_legacy'), { linkId: null, token: 'pl_legacytok' }, 'nilai lawas string polos tetap terbaca');
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('AUDIT-M-02: validasi konteks ekspor menandai field kosong dan tipe organisasi platform tampil', async (t) => {
  assert.deepEqual(exportContextErrors('', ''), { recipient: 'Penerima data wajib diisi.', purpose: 'Pemakaian data wajib diisi.' });
  assert.deepEqual(exportContextErrors('  ', 'Penelitian'), { recipient: 'Penerima data wajib diisi.' });
  assert.deepEqual(exportContextErrors('DPM', ''), { purpose: 'Pemakaian data wajib diisi.' });
  assert.deepEqual(exportContextErrors('DPM', 'Penelitian'), {});

  await hydrate(t.mock, {
    surveys: [survey('s_platformprof')],
    versions: [version('v_platformprof_1', 's_platformprof')],
    surveyProfiles: {
      s_platformprof: {
        id: 'platform', organization_name: 'Platform Svara', organization_type: 'platform',
        policy_url: 'https://contoh.test/privasi', terms_url: 'https://contoh.test/ketentuan', retention_days: null,
        data_request_contact: null, cross_border_transfer: null, source: 'platform',
      },
    },
    settings: { s_platformprof: { allowResults: true, allowIndividual: false, consentRequired: 'tidak' } },
  });
  const html = render(createElement(SettingsPage, { id: 's_platformprof' }), '/creator/surveys/s_platformprof/settings');
  assert.match(html, /Tipe organisasi<\/dt><dd[^>]*>Platform<\/dd>/, 'baris Tipe organisasi menampilkan Platform untuk lingkup platform');
});

test('AUDIT-06: sinkronisasi kode hanya mengisi kode kosong milik pertanyaan payload', () => {
  const generated = generatedQuestionCodeMap(
    [
      { key: 'q-kosong', code: '' },
      { key: 'q-terisi', code: 'KODE_KETIK' },
    ],
    [{ code: '' }, { code: 'KODE_KETIK' }],
    [{ code: 'Q02' }, { code: 'Q99' }],
  );
  assert.deepEqual([...generated.entries()], [['q-kosong', 'Q02']], 'hanya kode yang kosong saat payload dikirim yang disinkronkan');
  const result = applyGeneratedQuestionCodes([
    { key: 'q-baru', code: '' },
    { key: 'q-kosong', code: '' },
    { key: 'q-terisi', code: 'KODE_KETIK' },
  ], generated);
  assert.deepEqual(result.map((question) => [question.key, question.code]), [
    ['q-baru', ''],
    ['q-kosong', 'Q02'],
    ['q-terisi', 'KODE_KETIK'],
  ], 'pertanyaan baru/berpindah tidak tertimpa dan ketikan pengguna dipertahankan');
});

test('SUSUN-CODE-01: rekonsiliasi kode mengikuti key item meski urutan berubah saat save', () => {
  const snapshot = [
    { key: 'q-baru', code: '' },
    { key: 'q-lama', code: 'Q01' },
  ];
  const generated = generatedQuestionCodeMap(
    snapshot,
    [{ code: '' }, { code: 'Q01' }],
    [{ code: 'Q02' }, { code: 'Q01' }],
  );
  assert.deepEqual([...generated.entries()], [['q-baru', 'Q02']], 'server memberi kode bebas tanpa menabrak Q01 milik item lama');
  const reorderedCurrent = [snapshot[1]!, snapshot[0]!];
  const synced = applyGeneratedQuestionCodes(reorderedCurrent, generated);
  assert.deepEqual(synced.map((question) => [question.key, question.code]), [
    ['q-lama', 'Q01'],
    ['q-baru', 'Q02'],
  ], 'reorder selama save tidak memindahkan kode ke item lain');
});

test('SUSUN-SAVE-01: flush save serial menunggu edit yang terjadi selama save aktif', async () => {
  let latest = 'edit-1';
  const calls: string[] = [];
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const saver = createSerialSaver<string>(async (snapshot) => {
    calls.push(snapshot);
    if (calls.length === 1) await firstGate;
  });
  saver.markDirty();
  const firstFlush = saver.flush(() => latest);
  latest = 'edit-2';
  saver.markDirty();
  const publishFlush = saver.flush(() => latest);
  releaseFirst();
  await Promise.all([firstFlush, publishFlush]);
  assert.deepEqual(calls, ['edit-1', 'edit-2'], 'edit kedua disimpan dalam antrean yang sama sebelum flush publish selesai');
  assert.equal(saver.hasUnsaved(), false, 'save pertama tidak boleh menandai edit kedua sebagai tersimpan');
});

test('SUSUN-OPT-01: nilai opsi mengikuti posisi sesudah opsi dihapus lalu ditambah', () => {
  const scale = [1, 2, 3, 4, 5].map((value) => ({ key: `o${value}`, label: `L${value}`, value }));
  const afterDelete = withPositionalValues(scale.filter((option) => option.key !== 'o1'));
  assert.deepEqual(afterDelete.map((option) => option.value), [1, 2, 3, 4]);
  assert.deepEqual(afterDelete.map((option) => option.label), ['L2', 'L3', 'L4', 'L5']);
  const afterAdd = withPositionalValues([...afterDelete, { key: 'o6', label: 'Opsi 5', value: 0 }]);
  assert.deepEqual(afterAdd.map((option) => option.value), [1, 2, 3, 4, 5]);
});

test('SUSUN-OPT-02: nilai legacy tidak dinormalisasi otomatis, tetapi catatan menawarkan urut ulang eksplisit', () => {
  const legacy = {
    key: 'q1', code: 'Q1', type: 'likert' as const, required: true, section: 'Bagian 1', label: 'L', hint: '', dimension_code: '', direction: null,
    options: [
      { key: 'o1', label: 'Rendah', value: 8 },
      { key: 'o2', label: 'Sedang', value: 5 },
      { key: 'o3', label: 'Tinggi', value: 6 },
    ],
  };
  assert.deepEqual(nonSequentialOptionValues(legacy), [8, 5, 6], 'nilai lama terdeteksi tanpa diubah saat dimuat');
  assert.deepEqual(legacy.options.map((option) => option.value), [8, 5, 6], 'deteksi tidak menormalisasi data');
  assert.equal(nonSequentialOptionValues({ ...legacy, options: withPositionalValues(legacy.options) }), null, 'nilai 1..n tidak diberi peringatan');
  assert.equal(nonSequentialOptionValues({ ...legacy, type: 'short_text' as const, options: [] }), null, 'isian tidak punya nilai opsi');

  const html = render(createElement(OptionSequenceNotice, { values: [8, 5, 6], onReorder: () => {} }), '/creator/surveys/s_legacy/susun');
  assert.match(html, /Nilai opsi tidak berurutan \(8, 5, 6\)\./);
  const button = control(html, 'Urutkan ulang 1–3');
  assert.equal(button.tag, 'button');
  assert.deepEqual(withPositionalValues(legacy.options).map((option) => option.value), [1, 2, 3], 'aksi memakai penomoran posisi yang sama dengan tambah/hapus opsi');
});

test('SUSUN-TYPE-01: ganti ke isian meminta konfirmasi bila opsi akan terbuang; antar tipe pilihan opsi dipertahankan', () => {
  const question = {
    key: 'q1', code: 'Q1', type: 'likert' as const, required: true, section: 'Bagian 1', label: 'L', hint: '', dimension_code: '', direction: null,
    options: [{ key: 'o1', label: 'Kustom A', value: 1 }, { key: 'o2', label: 'Kustom B', value: 2 }],
  };
  assert.equal(typeChangeDropsOptions(question, 'short_text'), true);
  assert.equal(typeChangeDropsOptions(question, 'single_choice'), false);
  assert.equal(typeChangeDropsOptions({ ...question, options: [] }, 'short_text'), false);
  const asChoice = withQuestionType(question, 'single_choice');
  assert.deepEqual(asChoice.options.map((option) => option.label), ['Kustom A', 'Kustom B']);
  assert.deepEqual(withQuestionType(question, 'short_text').options, []);
});

test('SUSUN-PUBLISH-01: pemeriksaan sebelum terbit menolak metadata kosong, item tidak lengkap, dan kode duplikat', () => {
  const base = { title: 'Judul', purpose: 'Tujuan', object_label: 'Siswa', instructions: '', identity_gender_enabled: false, identity_age_enabled: false, questions: [{
    key: 'q1', code: 'Q1', type: 'likert' as const, required: true, section: 'Bagian 1', label: 'Label', hint: '', dimension_code: '', direction: null,
    options: [{ key: 'o1', label: 'A', value: 1 }, { key: 'o2', label: 'B', value: 2 }],
  }] };
  assert.deepEqual(draftProblems(base), []);
  assert.ok(draftProblems({ ...base, title: ' ' }).includes('Judul survei wajib diisi.'));
  assert.ok(draftProblems({ ...base, questions: [] }).includes('Minimal satu pertanyaan diperlukan.'));
  assert.ok(draftProblems({ ...base, questions: [{ ...base.questions[0], label: ' ' }] }).includes('Pertanyaan 1: label wajib diisi.'));
  assert.ok(draftProblems({ ...base, questions: [{ ...base.questions[0], options: [{ key: 'o1', label: 'A', value: 1 }] }] }).includes('Pertanyaan 1: minimal dua opsi.'));
  assert.ok(
    draftProblems({ ...base, questions: [base.questions[0], { ...base.questions[0], key: 'q2' }] }).includes('Kode item duplikat: Q1.'),
    'kode duplikat tetap ditolak sebelum dialog terbit memanggil server',
  );
});

test('GAP-3B: pemeriksaan draf menolak label opsi kembar dan menyebut pertanyaannya', () => {
  const base = { title: 'Judul', purpose: 'Tujuan', object_label: 'Siswa', instructions: '', identity_gender_enabled: false, identity_age_enabled: false, questions: [{
    key: 'q1', code: 'Q1', type: 'likert' as const, required: true, section: 'Bagian 1', label: 'Label', hint: '', dimension_code: '', direction: null,
    options: [
      { key: 'o1', label: '  Setuju  ', value: 1 },
      { key: 'o2', label: 'setuju', value: 2 },
      { key: 'o3', label: 'Tidak setuju', value: 3 },
    ],
  }] };
  assert.ok(draftProblems(base).includes('Pertanyaan 1: label opsi kembar tidak boleh diulang.'));
});

test('GAP-2A: isian Susun dan judul chrome memakai maxLength sesuai batas server', async (t) => {
  await hydrate(t.mock, {
    surveys: [{ ...susunFixture.survey, owner_id: OWNER.id }],
    versions: susunFixture.versions.map((item) => ({ ...item, question_ids: [...item.question_ids] })),
    questions: susunFixture.questions.map((item) => ({ ...item, type: item.version_id === 'v_demo1_2' ? 'single_choice' as const : item.type, option_ids: [...item.option_ids] })),
    options: susunFixture.options.map((item) => ({ ...item })),
  });
  const html = render(createElement(SusunPage, { id: 's_demo1' }), '/creator/surveys/s_demo1/susun');
  const expectations: Array<[string, number, number]> = [
    ['Judul survei', 200, 1],
    ['Judul survei di bilah atas', 200, 1],
    ['Nama bagian 1', 200, 1],
    ['Label pertanyaan 1', 1000, 1],
    ['Label opsi 1 pertanyaan 1', 300, 1],
  ];
  for (const [label, max, minimum] of expectations) {
    const tags = inputTags(html, label);
    assert.ok(tags.length >= minimum, `${label}: hanya ${tags.length} kontrol dirender`);
    for (const tag of tags) assert.ok(tag.includes(`maxLength="${max}"`), `${label}: ${tag}`);
  }
  const editorSource = readFileSync(join(process.cwd(), 'src/components/RichTextEditor.tsx'), 'utf8');
  for (const label of ['Tujuan survei', 'Petunjuk pengisian', 'Petunjuk pertanyaan']) {
    assert.ok(editorSource.includes('ariaLabel'), `${label}: editor rich text meneruskan nama aksesibel`);
  }
});

test('GAP-2B: galat 422 autosave menyebut isian dan batas dari details server', () => {
  const helper = (SusunModule as unknown as Record<string, unknown>).saveErrorMessage;
  assert.equal(typeof helper, 'function', 'helper pesan galat autosave harus tersedia');
  const message = (helper as (error: unknown) => string)(new ApiError(422, {
    code: 'validation_error',
    error: 'purpose terlalu panjang.',
    details: { field: 'purpose', max: 2000 },
  }));
  assert.equal(message, 'Tujuan survei maksimal 2000 karakter.');
});

test('SUSUN-CHIP-01: chip versi hanya memasangkan Terbit vN dan Draf vN+1 yang benar-benar ada', () => {
  assert.deepEqual(versionChipsFor(undefined, { id: 'v1', number: 1, status: 'draft' }), ['Draf v1']);
  assert.deepEqual(
    versionChipsFor({ id: 'v1', number: 1, status: 'published' }, { id: 'v2', number: 2, status: 'draft' }),
    ['Terbit v1', 'Draf v2'],
  );
  assert.deepEqual(
    versionChipsFor({ id: 'v2', number: 2, status: 'published' }, { id: 'v2', number: 2, status: 'published' }),
    ['Terbit v2'],
    'versi yang baru diterbitkan tidak boleh tampil ganda sebagai draf dan terbit',
  );
});

test('SUSUN-UI-01: kanvas Susun menampilkan status simpan, ghost petunjuk, dan label wajib inline', async (t) => {
  await hydrate(t.mock, {
    surveys: [{ ...susunFixture.survey, owner_id: OWNER.id }],
    versions: susunFixture.versions.map((item) => ({ ...item, question_ids: [...item.question_ids] })),
    questions: susunFixture.questions.map((item) => ({ ...item, hint: item.id === 'q_ad01_v2' ? null : item.hint, option_ids: [...item.option_ids] })),
    options: susunFixture.options.map((item) => ({ ...item })),
  });
  const html = render(createElement(SusunPage, { id: 's_demo1' }), '/creator/surveys/s_demo1/susun');
  assert.match(html, /Tersimpan/, 'indikator autosave harus terlihat sejak keadaan bersih');
  assert.match(html, /Pratinjau tampilan responden/, 'tombol pratinjau harus punya nama aksesibel');
  assert.match(html, /Tambahkan petunjuk untuk responden \(opsional\)/, 'petunjuk item harus menjadi ghost-input in-place');
  assert.match(html, /text-transparent caret-ink/, 'label pertanyaan memakai editor overlay agar tanda wajib tetap inline');
  assert.match(
    html,
    /Alat bantu ini membantu saya menyelesaikan tugas yang diberikan\.\s*<span class="text-danger"[^>]*>\*<\/span>[\s\S]{0,500}aria-label="Label pertanyaan 1"/,
    'tanda wajib harus berada di akhir label, bukan sebagai kontrol terpisah di ujung kartu',
  );
  assert.doesNotMatch(html, /Versi draf baru, belum diterbitkan\./, 'teks status draf tidak boleh menjadi petunjuk item');
  const sectionName = html.indexOf('aria-label="Nama bagian 1"');
  assert.ok(sectionName >= 0, 'judul bagian dapat diedit dengan nama aksesibel');
  for (const action of ['Naikkan', 'Turunkan', 'Hapus']) {
    const button = html.indexOf(`aria-label="${action} bagian 1"`);
    assert.ok(button > sectionName, `${action} bagian tetap dapat dikenali setelah judul bagian`);
  }
});

test('SUSUN-CHROME-01: chrome workspace sama di Susun, Bagikan, dan Hasil', async (t) => {
  await hydrate(t.mock, {
    surveys: [{ ...susunFixture.survey, owner_id: OWNER.id }],
    versions: susunFixture.versions.map((item) => ({ ...item, question_ids: [...item.question_ids] })),
    questions: susunFixture.questions.map((item) => ({ ...item, option_ids: [...item.option_ids] })),
    options: susunFixture.options.map((item) => ({ ...item })),
  });

  const pages = [
    { key: 'susun', label: 'Susun', html: render(createElement(SusunPage, { id: 's_demo1' }), '/creator/surveys/s_demo1/susun') },
    { key: 'share', label: 'Bagikan', html: render(createElement(SharePage, { id: 's_demo1' }), '/creator/surveys/s_demo1/share') },
    { key: 'results', label: 'Hasil', html: render(createElement(ResultsPage, { id: 's_demo1' }), '/creator/surveys/s_demo1/results') },
  ];
  for (const page of pages) {
    assert.match(page.html, /Ruang kerja survei/, `${page.label} memakai judul shell workspace yang sama`);
    assert.match(page.html, /data-survey-workspace="chrome"/, `${page.label} merender chrome bersama`);
    assert.match(page.html, /Pengalaman penggunaan alat bantu tugas/, `${page.label} menampilkan judul survei`);
    assert.match(page.html, /Terbit v1/, `${page.label} menampilkan chip versi terbit`);
    assert.match(page.html, /Draf v2/, `${page.label} menampilkan chip versi draf`);
    assert.match(page.html, /Tersimpan/, `${page.label} menyimpan ruang indikator autosave`);
    assert.match(page.html, /Pratinjau tampilan responden/, `${page.label} menampilkan aksi pratinjau`);
    assert.match(page.html, /Menu survei/, `${page.label} menampilkan menu survei`);
    // Chip Susun berada di awal kanvas editor, sedangkan Bagikan/Hasil tetap di kepala.
    const positions = [
      'data-survey-workspace="title"',
      ...(page.key === 'susun' ? [] : ['data-survey-workspace="version-chips"']),
      'data-survey-workspace="actions"',
      'data-survey-workspace="save-indicator"',
      'data-survey-workspace="publish-button"',
      'data-survey-workspace="tabs"',
    ].map((needle) => page.html.indexOf(needle));
    if (page.key === 'susun') {
      assert.equal([...page.html.matchAll(/<main\b/gu)].length, 1, 'Susun memakai satu landmark utama dari Shell');
      assert.match(page.html, /<div data-survey-workspace="editor"[^>]*><div [^>]*data-survey-workspace="version-chips"/u,
        'chip versi Susun mendapat baris sendiri di awal kanvas editor');
    }
    assert.ok(positions.every((position) => position >= 0), `${page.label} memuat seluruh slot chrome`);
    assert.deepEqual([...positions].sort((a, b) => a - b), positions, `${page.label} memakai urutan slot chrome yang sama`);
    const active = new RegExp(`<span data-survey-workspace="tab"[^>]*><a[^>]*aria-current="page"[^>]*>${page.label}</a>`);
    assert.match(page.html, active, `${page.label} menandai tab aktif`);
  }
});

test('judul panjang dapat dibaca dan diedit dalam beberapa baris di kepala ruang kerja dan kartu Susun', async (t) => {
  const title = 'ANGKET KEPUASAN LAYANAN PERPUSTAKAAN';
  await hydrate(t.mock, {
    surveys: [survey('s_judul_panjang', { title, status: 'draft' })],
    versions: [version('v_judul_panjang', 's_judul_panjang', { status: 'draft', published_at: null })],
  });
  const html = render(createElement(SusunPage, { id: 's_judul_panjang' }), '/creator/surveys/s_judul_panjang/susun');
  const titles = [...inputTags(html, 'Judul survei di bilah atas'), ...inputTags(html, 'Judul survei')];
  assert.equal(titles.length, 2);
  for (const tag of titles) {
    assert.match(tag, /^<textarea\b/, 'judul harus dapat membungkus teks, bukan menggeser input satu baris');
    assert.match(tag, new RegExp(`maxLength="${CLIENT_SURVEY_FIELD_LIMIT.title}"`));
  }
  assert.equal([...html.matchAll(new RegExp(`>${title}</textarea>`, 'g'))].length, 2);
});

test('SUSUN-UI-02: kepala bagian responden tidak menampilkan hitungan pertanyaan creator', () => {
  const html = render(createElement(SurveySectionHeader, { index: 1, name: 'Penerimaan' }), '/creator/surveys/s_demo1/susun');
  assert.match(html, /Bagian 1/);
  assert.match(html, /Penerimaan/);
  assert.doesNotMatch(html, /pertanyaan/, 'hitungan hanya boleh tampil di kepala bagian creator');
});

test('bagian tanpa nama tidak menampilkan placeholder tetapi masih dapat diberi nama', async (t) => {
  await hydrate(t.mock, {
    surveys: [{ ...susunFixture.survey, owner_id: OWNER.id }],
    versions: susunFixture.versions.map((item) => ({ ...item, question_ids: [...item.question_ids] })),
    questions: susunFixture.questions.map((item) => ({ ...item, option_ids: [...item.option_ids], section: '' })),
    options: susunFixture.options.map((item) => ({ ...item })),
  });
  const html = render(createElement(SusunPage, { id: 's_demo1' }), '/creator/surveys/s_demo1/susun');
  const [section] = inputTags(html, 'Nama bagian 1');
  assert.ok(section, 'nama bagian tetap bisa diedit');
  assert.doesNotMatch(section, /placeholder="Nama bagian"/);
});

test('SUSUN-UI-03: bagian tanpa nama tidak memakai nama tiruan "Umum"', () => {
  assert.equal(sectionDisplayName('Bagian 2'), '');
  assert.equal(sectionDisplayName(''), '');
  assert.equal(sectionDisplayName('Bagian 1 · Penerimaan'), 'Penerimaan');
  assert.equal(sectionDisplayName('Layanan'), 'Layanan');
});

test('SUSUN-UI-04: kontrol opsi dan bagian punya nama aksesibel bernomor', async (t) => {
  await hydrate(t.mock, {
    surveys: [{ ...susunFixture.survey, owner_id: OWNER.id }],
    versions: susunFixture.versions.map((item) => ({ ...item, question_ids: [...item.question_ids] })),
    questions: susunFixture.questions.map((item) => ({ ...item, type: item.version_id === 'v_demo1_2' ? 'single_choice' as const : item.type, option_ids: [...item.option_ids] })),
    options: susunFixture.options.map((item) => ({ ...item })),
  });
  const html = render(createElement(SusunPage, { id: 's_demo1' }), '/creator/surveys/s_demo1/susun');
  assert.match(html, /aria-label="Label opsi 1 pertanyaan 1"/);
  assert.match(html, /aria-label="Label opsi 2 pertanyaan 1"/);
  assert.doesNotMatch(html, /aria-label="Label opsi pertanyaan 1"/);
  assert.match(html, /aria-label="Turunkan bagian 1"/);
  assert.match(html, /aria-label="Hapus bagian 1"/);
});

test('SUSUN-UI-05: survei tanpa pertanyaan menawarkan tipe pertanyaan pertama', async (t) => {
  await hydrate(t.mock, {
    surveys: [{ ...susunFixture.survey, owner_id: OWNER.id }],
    versions: susunFixture.versions.map((item) => ({ ...item, question_ids: [] })),
    questions: [],
    options: [],
  });
  const html = render(createElement(SusunPage, { id: 's_demo1' }), '/creator/surveys/s_demo1/susun');
  assert.match(html, /Mulai dengan pertanyaan pertama/);
  for (const label of ['Skala', 'Pilihan', 'Isian']) assert.match(html, new RegExp(`</svg></span> ${label}</button>`));
  assert.doesNotMatch(html, /Tambah bagian/, 'tambah bagian baru muncul setelah ada pertanyaan');
});

test('SUSUN-UI-06: fokus sesudah hapus pindah ke pertanyaan tetangga, atau ke awal survei kosong', () => {
  const keys = ['a', 'b', 'c', 'd'];
  assert.equal(deleteFocusTarget(keys, ['b']), 'c');
  assert.equal(deleteFocusTarget(keys, ['d']), 'c');
  assert.equal(deleteFocusTarget(keys, ['b', 'c']), 'd');
  assert.equal(deleteFocusTarget(keys, ['c', 'd']), 'b');
  assert.equal(deleteFocusTarget(['a'], ['a']), 'empty');
});

test('SUSUN-UI-07: survei arsip di Susun menjelaskan akibat mengedit dan jalan memulihkan', async (t) => {
  await hydrate(t.mock, {
    surveys: [{ ...susunFixture.survey, owner_id: OWNER.id, status: 'archived' as const }],
    versions: susunFixture.versions.map((item) => ({ ...item, question_ids: [...item.question_ids] })),
    questions: susunFixture.questions.map((item) => ({ ...item, option_ids: [...item.option_ids] })),
    options: susunFixture.options.map((item) => ({ ...item })),
  });
  const html = render(createElement(SusunPage, { id: 's_demo1' }), '/creator/surveys/s_demo1/susun');
  assert.match(html, /Survei diarsipkan/);
  assert.match(html, /href="\/creator\/surveys\/s_demo1\/history"/);
});

test('UI-TARGET-01: tombol ikon dan pemicu sidebar memenuhi target sentuh 44px', () => {
  const icon = renderToStaticMarkup(createElement(Button, { size: 'icon', 'aria-label': 'Uji' }));
  assert.match(icon, /class="[^"]*\bsize-11\b/);
  assert.doesNotMatch(icon, /\bsize-9\b/);
  const trigger = renderToStaticMarkup(createElement(SidebarProvider, null, createElement(SidebarTrigger)));
  assert.match(trigger, /data-slot="sidebar-trigger"[^>]*\bsize-11\b/);
});

test('SUSUN-SEC-01: nama bagian kembar ditolak agar dua bagian tidak tergabung diam-diam', () => {
  const keys = ['Layanan', 'Bagian 2', 'Bagian 1 · Fasilitas'];
  assert.equal(sectionNameConflict('Layanan', 'Bagian 2', keys), 0);
  assert.equal(sectionNameConflict('  layanan ', 'Bagian 2', keys), 0, 'perbandingan abaikan huruf besar dan spasi');
  assert.equal(sectionNameConflict('Fasilitas', 'Bagian 2', keys), 2, 'nama tampilan data lama ikut dihitung');
  assert.equal(sectionNameConflict('Bagian 2', 'Layanan', keys), 1, 'kunci bawaan bagian lain juga bentrok');
  assert.equal(sectionNameConflict('Layanan', 'Layanan', keys), null, 'nama sendiri tidak bentrok');
  assert.equal(sectionNameConflict('Komentar', 'Bagian 2', keys), null);
  assert.equal(sectionNameConflict('', 'Bagian 2', keys), null);
  assert.equal(unusedSectionKey(['Bagian 1', 'Bagian 3'], 3), 'Bagian 2');
  assert.equal(unusedSectionKey(['Bagian 1'], 2), 'Bagian 2');
});

test('SUSUN-EXPORT-01: payload UI Susun tidak lagi mengisi group_code', () => {
  const payload = susunPayloadFor({
    identity_gender_enabled: false,
    identity_age_enabled: false,
    title: 'Survei uji',
    purpose: 'Menguji payload',
    object_label: 'Layanan',
    instructions: '',
    questions: [{
      key: 'q1', code: '', type: 'likert', required: true, section: 'Bagian 1 · Layanan', label: 'Pertanyaan uji', hint: '',
      dimension_code: '', direction: null,
      options: [
        { key: 'o1', label: 'Tidak setuju', value: 1 },
        { key: 'o2', label: 'Setuju', value: 2 },
      ],
    }],
  }, null);
  assert.deepEqual(payload.questions.map((question) => question.group_code), [null], 'versi yang disusun UI baru tidak boleh mengisi ulang kode grup legacy');
});

test('AUDIT-01: label akses hasil menjelaskan pemegang izin, bukan pemilik survei', async (t) => {
  await hydrate(t.mock, {
    surveys: [survey('s_settings')],
    versions: [version('v_settings_1', 's_settings')],
    settings: { s_settings: { allowResults: true, allowIndividual: false, consentRequired: 'tidak' } },
  });
  const html = render(createElement(SettingsPage, { id: 's_settings' }), '/creator/surveys/s_settings/settings');
  assert.match(html, /Pemegang izin akses boleh melihat ringkasan agregat/);
  assert.match(html, /Pemegang izin akses boleh membaca jawaban individual/);
  assert.match(html, /Pembuat survei dan admin organisasi selalu dapat melihat hasil lengkap/);
  assert.doesNotMatch(html, /Pembuat survei boleh melihat ringkasan agregat|Pembuat survei boleh membaca jawaban individual/);
});

test('PR30: sinkronisasi ulang grant mempertahankan draft dirty dan membersihkan baris bersih', () => {
  const grant: AccessGrant = {
    id: 'g_unit', account_id: 'u_target', survey_id: 's_unit',
    can_read_individual: true, can_export: false, can_read_free_text: false,
    purpose: 'Uji', expires_at: null,
  };
  const server = serverGrantPermissions(grant);
  const merged = mergeGrantDrafts([grant], {
    g_unit: { ...server, export: true },
    g_lama_dihapus: { read: false, export: true, text: true },
  }, new Set(['g_unit']));
  assert.deepEqual(merged.g_unit, { read: true, export: true, text: false }, 'draft dirty tetap ada setelah re-sync');
  assert.equal(merged.g_lama_dihapus, undefined, 'draft untuk grant yang sudah tidak ada tidak dipertahankan');
  assert.equal(countDirtyGrantDrafts([grant], merged), 1);

  const cleanResync = mergeGrantDrafts([grant], { g_unit: { read: false, export: false, text: false } }, new Set());
  assert.deepEqual(cleanResync.g_unit, server, 'baris yang tidak dirty mengikuti nilai server terbaru');
  assert.equal(countDirtyGrantDrafts([grant], cleanResync), 0);
});

test('PR30: validasi cakupan baru menolak owner, org_admin se-organisasi, dan duplikat', () => {
  const surveyRow = { id: 's_unit', owner_id: 'u_owner', organization_id: 'org_a' };
  const grant: AccessGrant = {
    id: 'g_existing', account_id: 'u_target', survey_id: 's_unit',
    can_read_individual: true, can_export: false, can_read_free_text: false,
    purpose: 'Uji', expires_at: null,
  };
  assert.equal(newGrantScopeProblem({ id: 'u_owner', role: 'creator', organization_id: 'org_a' }, surveyRow, []), 'owner_redundant');
  assert.equal(newGrantScopeProblem({ id: 'u_orgadmin', role: 'org_admin', organization_id: 'org_a' }, surveyRow, []), 'org_admin_redundant');
  assert.equal(newGrantScopeProblem({ id: 'u_target', role: 'creator', organization_id: null }, surveyRow, [grant]), 'duplicate');
  assert.equal(newGrantScopeProblem({ id: 'u_lain', role: 'creator', organization_id: 'org_a' }, surveyRow, []), null);
});


test('PR30 tahap 3: akses efektif grant membedakan metadata, agregat, individual, dan ekspor sesuai pengaturan', () => {
  const noFlags = { can_read_individual: false, can_export: false, can_read_free_text: false };
  assert.equal(effectiveGrantAccess(noFlags, { allowResults: false, allowIndividual: false }), 'Metadata');
  assert.equal(effectiveGrantAccess(noFlags, { allowResults: true, allowIndividual: false }), 'Metadata · Agregat');

  const limited = effectiveGrantAccess(
    { can_read_individual: true, can_export: true, can_read_free_text: true },
    { allowResults: true, allowIndividual: false },
  );
  assert.equal(limited, 'Metadata · Agregat · Ekspor kodebook', 'allowIndividual=false tidak boleh menyatakan akses individual/ekspor data');
  assert.ok(!limited.includes('Jawaban individual'));
  assert.ok(!limited.includes('Teks bebas'), 'teks bebas tidak efektif tanpa akses individual');

  assert.equal(
    effectiveGrantAccess(
      { can_read_individual: true, can_export: true, can_read_free_text: true },
      { allowResults: false, allowIndividual: true },
    ),
    'Metadata · Jawaban individual · Teks bebas · Ekspor data',
  );
});

test('PR30 tahap 3: cakupan lintas organisasi hanya dihitung bila survei organisasi dan pemegang grant berbeda organisasi', () => {
  const grant = { survey_id: 's_org' };
  const orgSurvey = { organization_id: 'org_a' };
  assert.equal(isCrossOrgGrant(grant, { organization_id: 'org_b' }, orgSurvey), true);
  assert.equal(isCrossOrgGrant(grant, { organization_id: null }, orgSurvey), true);
  assert.equal(isCrossOrgGrant(grant, undefined, orgSurvey), false, 'akun yang tidak diketahui tidak dapat dibuktikan lintas-org');
  assert.equal(isCrossOrgGrant(grant, { organization_id: 'org_a' }, orgSurvey), false);
  assert.equal(isCrossOrgGrant(grant, { organization_id: 'org_b' }, { organization_id: null }), false, 'survei personal tidak punya batas organisasi untuk dilintasi');
  assert.equal(isCrossOrgGrant({ survey_id: null }, { organization_id: 'org_b' }, orgSurvey), false, 'grant warisan tanpa survei tidak dapat diklasifikasikan sebagai lintas-org');
});


test('PR30 tahap 3: cross_border_transfer null adalah belum diisi, bukan Tidak', () => {
  assert.equal(crossBorderTransferText(null), 'Belum diisi');
  assert.equal(crossBorderTransferText(undefined), 'Belum diisi');
  assert.equal(crossBorderTransferText(0), 'Tidak');
  assert.equal(crossBorderTransferText(1), 'Ya');
});


test('PR30 tahap 3: checkbox dan label tabel izin memiliki hit-area memadai', () => {
  const account: Account = { id: 'u_target', display_name: 'Petugas Uji', role: 'creator', status: 'active', organization_id: null };
  const survey: Survey = { ...baseSurvey, id: 's_grant_ui', owner_id: 'u_owner', title: 'Survei Hit Area' };
  const grant: AccessGrant = {
    id: 'g_hit_area', account_id: account.id, survey_id: survey.id,
    can_read_individual: true, can_export: false, can_read_free_text: false,
    purpose: 'Uji hit area', expires_at: null,
  };
  const GrantDataTable = DataTable<AccessGrant, unknown>;
  const html = render(createElement(TooltipProvider, null,
    createElement(GrantDataTable, {
      columns: grantColumns({
        accounts: [account], surveys: [survey], grants: {},
        onToggle: () => undefined, onRevoke: () => undefined,
        revokeBusyId: null, revokeDisabled: false,
      }),
      data: [grant], caption: 'Cakupan uji', emptyMessage: 'Kosong', compact: true,
    })), '/admin/accounts');
  assert.match(html, /<button(?=[^>]*id="g_hit_area-read")(?=[^>]*class="[^"]*size-6)[^>]*>/, 'checkbox berukuran minimal 24px');
  assert.match(html, /<label(?=[^>]*for="g_hit_area-read")(?=[^>]*class="[^"]*min-h-11)[^>]*>/, 'label punya hit-area 44px');
});

test('AUDIT-M2-03: arsip tersembunyi bawaan, aksi hapus draf di daftar, dan pulihkan di riwayat', async (t) => {
  assert.equal(surveyNeverPublished([{ published_at: null }, {}]), true, 'draf tanpa versi terbit memenuhi syarat hapus');
  assert.equal(surveyNeverPublished([{ published_at: '2026-11-03T03:00:00Z' }]), false, 'pernah terbit tidak memenuhi syarat hapus');

  await hydrate(t.mock, {
    surveys: [
      survey('s_aktif_m2', { status: 'published', current_version_id: 'v_aktif_m2' }),
      survey('s_arsip_m2', { status: 'archived' }),
      survey('s_draf_m2', { status: 'draft' }),
    ],
    versions: [
      version('v_aktif_m2', 's_aktif_m2', { status: 'published', published_at: '2026-11-03T03:00:00Z' }),
      version('v_draf_m2', 's_draf_m2', { status: 'draft', published_at: null }),
    ],
  });

  const list = render(createElement(CreatorListPage), '/creator');
  assert.match(list, /Survei s_aktif_m2/, 'survei aktif tampil pada filter bawaan');
  assert.match(list, /Survei s_draf_m2/, 'draf tampil pada filter bawaan');
  assert.doesNotMatch(list, /Survei s_arsip_m2/, 'survei arsip tersembunyi pada filter bawaan');
  assert.match(list, /aria-label="Hapus draf Survei s_draf_m2"/, 'draf murni punya aksi hapus dengan nama aksesibel berjudul');
  assert.doesNotMatch(list, /Hapus draf Survei s_aktif_m2/, 'survei yang pernah terbit tidak menampilkan aksi hapus');

  await hydrate(t.mock, {
    surveys: [survey('s_arsip_saja', { status: 'archived' })],
    versions: [],
  });
  const empty = render(createElement(CreatorListPage), '/creator');
  assert.match(empty, /Pilih filter Arsip untuk melihatnya/, 'empty state mengarahkan ke filter Arsip saat semua tersembunyi');

  await hydrate(t.mock, {
    surveys: [survey('s_arsip_m2', { status: 'archived' })],
    versions: [version('v_arsip_m2', 's_arsip_m2', { status: 'closed', published_at: '2026-11-03T03:00:00Z', closed_at: '2026-11-05T03:00:00Z' })],
  });
  const archivedHistory = render(createElement(HistoryPage, { id: 's_arsip_m2' }), '/creator/surveys/s_arsip_m2/history');
  assert.match(archivedHistory, /Pulihkan survei/, 'riwayat arsip menawarkan pemulihan');
  assert.doesNotMatch(archivedHistory, />Arsipkan survei</, 'tombol arsip tidak lagi ditampilkan untuk survei terarsip');
  assert.doesNotMatch(archivedHistory, />Hapus draf</, 'survei yang pernah terbit tidak menawarkan hapus draf di riwayat');

  await hydrate(t.mock, {
    surveys: [survey('s_draf_m2', { status: 'draft' })],
    versions: [version('v_draf_m2', 's_draf_m2', { status: 'draft', published_at: null })],
  });
  const draftHistory = render(createElement(HistoryPage, { id: 's_draf_m2' }), '/creator/surveys/s_draf_m2/history');
  assert.match(draftHistory, />Hapus draf</, 'riwayat draf murni menawarkan hapus draf');
});

test('AUDIT-M3-01: sanitasi tujuan next sesudah login mencegah open redirect', () => {
  // Kasus aman diteruskan apa adanya, termasuk query.
  assert.equal(safeLoginNext('/creator/surveys/s_demo1/edit', 'creator'), '/creator/surveys/s_demo1/edit');
  assert.equal(safeLoginNext('/creator?state=success', 'creator'), '/creator?state=success');
  assert.equal(safeLoginNext('/admin/accounts', 'super_admin'), '/admin/accounts');
  assert.equal(safeLoginNext('/creator/org', 'org_admin'), '/creator/org');
  assert.equal(safeLoginNext('/creator/org', 'creator'), null, 'creator tidak boleh diarahkan ke daftar survei khusus org_admin');
  assert.equal(safeLoginNext('/creator/org/detail', 'creator'), null, 'sub-path /creator/org juga khusus org_admin');
  // Open redirect ditolak.
  assert.equal(safeLoginNext('//evil.com', 'creator'), null, 'double slash');
  assert.equal(safeLoginNext('https://evil.com', 'creator'), null, 'skema absolut');
  assert.equal(safeLoginNext('/\\evil', 'creator'), null, 'backslash');
  assert.equal(safeLoginNext('evil.com', 'creator'), null, 'tanpa garis miring');
  assert.equal(safeLoginNext('', 'creator'), null);
  assert.equal(safeLoginNext(null, 'creator'), null);
  // Rute peran lain ditolak.
  assert.equal(safeLoginNext('/admin/accounts', 'creator'), null, 'creator tidak ke area admin');
  assert.equal(safeLoginNext('/creator', 'super_admin'), null, 'super_admin tidak ke area creator');
  // Prefix palsu tidak lolos.
  assert.equal(safeLoginNext('/creatorpalsu', 'creator'), null, 'awalan tanpa batas segmen');
  // Panjang berlebih ditolak.
  assert.equal(safeLoginNext('/creator/' + 'x'.repeat(300), 'creator'), null, 'panjang berlebih');
  // Traversal segmen titik tidak boleh kabur dari area peran walau prefix mentah cocok.
  assert.equal(safeLoginNext('/creator/../admin/accounts', 'creator'), null, 'traversal ke admin');
  assert.equal(safeLoginNext('/creator/../api/auth/verify-email?token=x', 'creator'), null, 'traversal ke /api');
  assert.equal(safeLoginNext('/creator/%2e%2e/admin', 'creator'), null, 'traversal terenkode');
  assert.equal(safeLoginNext('/creator/%2E%2E/admin', 'creator'), null, 'traversal terenkode kapital');
  assert.equal(safeLoginNext('/creator/x/../../admin', 'creator'), null, 'traversal dua segmen');
  // Traversal yang tetap di dalam area peran dinormalkan ke bentuk kanonik.
  assert.equal(safeLoginNext('/creator/x/../surveys/s_demo1/edit', 'creator'), '/creator/surveys/s_demo1/edit', 'traversal dalam area dinormalkan');
});

test('AUDIT-M3-02: pratinjau memuat pengantar responden dan keterangan bukti wajib unggah', async (t) => {
  await hydrate(t.mock, {
    surveys: [survey('s_prev_m3', { status: 'draft', consent_required: 'wajib_upload' })],
    versions: [version('v_prev_m3', 's_prev_m3', { status: 'draft', published_at: null })],
    surveyNotices: {
      s_prev_m3: {
        id: 'ntc_prev', version: '2.1', effective_date: '1 November 2026', purpose: 'Menilai layanan.',
        data_categories: 'Jawaban survei', module15_usage: 'Tidak diteruskan', retention_text: 'Satu tahun',
        recipients: 'Pengelola survei', contact: 'dpo@contoh.test', rights: 'Hak akses dan penarikan',
        child_data_text: 'Bukti pendukung wajib', cross_border_text: 'Tidak ada transfer', source: 'organization',
      },
    },
    surveyProfiles: {
      s_prev_m3: {
        id: 'sp_prev', organization_name: 'SMK Pratinjau', organization_type: 'school', policy_url: 'https://contoh.test/p',
        terms_url: 'https://contoh.test/t', retention_days: 365, data_request_contact: 'dpo@contoh.test',
        cross_border_transfer: null, source: 'organization',
      },
    },
  });
  const html = render(createElement(PreviewCanvas, {
    surveyId: 's_prev_m3',
    draft: { title: 'Survei s_prev_m3', purpose: 'Menilai layanan.', object_label: 'Siswa', instructions: '', identity_gender_enabled: true, identity_age_enabled: false, questions: [] },
  }), '/creator/surveys/s_prev_m3/susun');
  assert.match(html, /Pratinjau pengantar responden/, 'langkah pengantar menjadi langkah awal pratinjau');
  assert.match(html, /Jenis akses/);
  assert.match(html, /Tautan umum/);
  assert.match(html, /Penggunaan data Anda/, 'bagian pemberitahuan tampil');
  assert.match(html, /jenis kelamin \(opsional\)/);
  assert.doesNotMatch(html, /usia \(opsional\)/);
  assert.match(html, /Pemberitahuan versi 2\.1/, 'versi notice yang berlaku tampil');
  assert.match(html, /SMK Pratinjau/, 'penyelenggara tampil');
  assert.match(html, /Wajib diunggah/, 'keterangan bukti pendukung tampil untuk survei wajib_upload');
  assert.match(html, /Saya sudah membaca pemberitahuan/, 'blok persetujuan tampil');
  assert.doesNotMatch(html, /type="file"/, 'tidak ada kontrol unggah dalam mode baca saja');
  const introTab = control(html, 'Pengantar');
  const formTab = control(html, 'Formulir');
  assert.match(introTab.attrs, /aria-pressed="true"/, 'Pengantar menjadi langkah awal');
  assert.match(formTab.attrs, /aria-pressed="false"/, 'Formulir tersedia sebagai langkah berikutnya');

  const formHtml = render(createElement(PreviewCanvas, {
    surveyId: 's_prev_m3', initialStep: 'form',
    draft: { title: 'Survei s_prev_m3', purpose: 'Menilai layanan.', object_label: 'Siswa', instructions: 'Isi dengan jujur.', identity_gender_enabled: false, identity_age_enabled: true, questions: [] },
  }), '/creator/surveys/s_prev_m3/susun');
  assert.match(formHtml, /Isi dengan jujur/, 'langkah Formulir tetap menampilkan isi survei');
  assert.match(formHtml, /Nama responden/);
  assert.match(formHtml, /Email responden/);
  assert.match(formHtml, /<label for="preview-respondent-age"[^>]*>Usia<\/label>/);
  const ageInput = formHtml.match(/<input\b[^>]* id="preview-respondent-age"[^>]*>/)?.[0];
  assert.ok(ageInput, 'usia opsional tetap memiliki kontrol isian');
  assert.doesNotMatch(ageInput, /\brequired=/, 'usia tidak wajib');
  assert.doesNotMatch(formHtml, /id="preview-respondent-gender"/, 'jenis kelamin tidak ditampilkan');
  assert.doesNotMatch(formHtml, /Pemberitahuan versi 2\.1/, 'notice tidak dirender ulang di langkah Formulir');
});

test('RT-A11Y-01: toolbar format teks berlabel, memakai aria-pressed, dan tetap terjangkau keyboard', () => {
  const source = readFileSync(join(process.cwd(), 'src/components/RichTextEditor.tsx'), 'utf8');
  assert.match(source, /role="toolbar"/);
  for (const label of ['Tebal', 'Miring', 'Garis bawah', 'Tautan', 'Daftar berpoin', 'Daftar bernomor', 'Hapus format']) {
    assert.match(source, new RegExp(`label="${label}"`), label);
  }
  assert.match(source, /aria-pressed=\{pressed \?\? false\}/);
  assert.match(source, /onFocusCapture/);
  assert.match(source, /onBlurCapture/);
  assert.match(source, /toggleBold/);
  assert.match(source, /toggleItalic/);
  assert.match(source, /toggleUnderline/);
});

test('RT-RENDER-01: renderer bersama meng-escape teks lama dan mempertahankan HTML terbatas tersanitasi', () => {
  const plain = renderToStaticMarkup(createElement(RichText, { value: ['Satu <b>bukan tag</b>', 'Dua'].join(String.fromCharCode(10)) }));
  assert.match(plain, /Satu &lt;b&gt;bukan tag&lt;\/b&gt;<br>Dua/);
  assert.doesNotMatch(plain, /<b>bukan tag<\/b>/);
  const rich = renderToStaticMarkup(createElement(RichText, { value: '<p>Satu <strong>tebal</strong> <a href="https://contoh.test" target="_blank" rel="noopener noreferrer">tautan</a></p>' }));
  assert.match(rich, /<strong>tebal<\/strong>/);
  assert.match(rich, /rel="noopener noreferrer"/);
  const hostile = renderToStaticMarkup(createElement(RichText, { value: '<p onclick="x()"><strong>aman</strong><script>alert(1)</script><a href="javascript:alert(1)">jahat</a></p>' }));
  assert.match(hostile, /<strong>aman<\/strong>/);
  assert.doesNotMatch(hostile, /script|onclick|javascript:/);
});

test('UIX-21: toolbar filter daftar survei tetap tampil saat hasil filter kosong', async (t) => {
  await hydrate(t.mock, {
    surveys: [survey('s_arsip', { status: 'archived' })],
    versions: [],
  });

  // Filter bawaan "Aktif" menyaring satu-satunya survei (arsip): tabel kosong, tetapi
  // kontrol filter tidak boleh ikut hilang — tanpanya pengguna tidak bisa berpindah filter.
  const html = render(createElement(CreatorListPage), '/creator');
  assert.match(html, /Cari judul…/, 'isian pencarian tetap tampil saat hasil filter kosong');
  assert.match(html, /aria-label="Filter status"/, 'pemilih status tetap tampil saat hasil filter kosong');
  assert.match(html, /Semua survei disembunyikan sebagai arsip/, 'pesan kosong menjelaskan cara melihat arsip');
});

test('UIX-21: toolbar filter daftar survei tetap tampil saat belum ada survei sama sekali', async (t) => {
  await hydrate(t.mock, { surveys: [], versions: [] });

  const html = render(createElement(CreatorListPage), '/creator');
  assert.match(html, /Cari judul…/, 'isian pencarian tetap tampil saat daftar kosong');
  assert.match(html, /aria-label="Filter status"/, 'pemilih status tetap tampil saat daftar kosong');
  assert.match(html, /Belum memiliki survei/, 'pesan kosong pertama tetap informatif');
});
