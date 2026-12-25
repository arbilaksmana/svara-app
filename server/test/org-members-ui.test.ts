import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime.js';
import { PathnameContext, SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime.js';
import { AdminOrgMembersPage } from '../../src/screens/OrgMembers.tsx';
import { AdminOrgPage } from '../../src/screens/Org.tsx';
import { ToastProvider } from '../../src/components/Toast.tsx';
import { ROUTES } from '../../src/lib/routes.ts';
import * as store from '../../src/lib/store.ts';
import type { BootstrapData } from '../../src/lib/api.ts';
import type { OrgAuditRow, OrgInvitation, OrgMember, OrgProfile } from '../../src/lib/types.ts';

const router = {
  back: () => {}, forward: () => {}, refresh: () => {}, hmrRefresh: () => {}, push: () => {}, replace: () => {},
  prefetch: () => {}, bfcacheId: 'test',
};

/** Sesi org_admin dari bootstrap nyata-shape agar chrome sidebar dan badge "Anda" teruji. */
async function orgAdminSession(): Promise<void> {
  const payload: BootstrapData = {
    account: {
      id: 'u_orgadmin', display_name: 'Admin Organisasi', email: 'orgadmin@contoh.test', role: 'org_admin', status: 'active',
      organization_id: 'org_contoh',
    },
    surveys: [], versions: [], profiles: [], notices: [], surveyProfiles: {}, questions: [], options: [],
    invitations: [], publicLinks: [], assignments: [], settings: {}, grants: [], accounts: [], organizations: [],
    auditLogs: [], integrationEvents: [], dataRequests: [], serverTime: '2026-11-26T00:00:00Z',
  } as unknown as BootstrapData;
  const original = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ data: payload })) as typeof fetch;
  try {
    await store.loadBootstrap();
  } finally {
    globalThis.fetch = original;
  }
}

function renderNode(pathname: string, node: ReactNode): string {
  return renderToStaticMarkup(
    createElement(AppRouterContext.Provider, { value: router },
      createElement(PathnameContext.Provider, { value: pathname },
        createElement(SearchParamsContext.Provider, { value: new URLSearchParams() },
          createElement(ToastProvider, null, node)))),
  );
}

const PROFILE: OrgProfile = {
  id: 'org_contoh', organization_name: 'SMK Contoh', organization_type: 'school',
  policy_url: 'https://contoh.test/privasi', terms_url: 'https://contoh.test/ketentuan', retention_days: 365, data_request_contact: 'dpo@contoh.test',
  cross_border_transfer: null, notice_version: '1.0',
};
const MEMBERS: OrgMember[] = [
  { id: 'u_creator', email: 'creator@contoh.test', display_name: 'Creator Aktif', role: 'creator', status: 'active', created_at: '2026-11-01T01:00:00Z' },
  { id: 'u_admin_lain', email: 'admin2@contoh.test', display_name: 'Admin Lain', role: 'org_admin', status: 'active', created_at: '2026-11-01T01:00:00Z' },
  { id: 'u_orgadmin', email: 'orgadmin@contoh.test', display_name: 'Admin Organisasi', role: 'org_admin', status: 'active', created_at: '2026-11-01T01:00:00Z' },
];
const INVITATIONS: OrgInvitation[] = [
  { id: 'oi_1', organization_id: 'org_contoh', code: 'ORG-KODE-1', created_at: '2026-11-10T02:00:00Z', expires_at: '2026-12-01T02:00:00Z', revoked_at: null, used_at: null, used_by: null, status: 'active' },
];
const AUDIT: OrgAuditRow[] = [
  { id: 'oa_1', at: '2026-11-12T03:00:00Z', actor: 'Admin Organisasi', action: 'Ubah profil', object: 'org_contoh', outcome: 'berhasil', metadata: '{"notice_version":"1.0"}' },
];

function orgFetch(mock: TestContext['mock']): void {
  mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('/org/profile')) {
      return Response.json({ data: { source: 'organization', profile: PROFILE, notices: [] } });
    }
    if (url.includes('/org/members')) return Response.json({ data: { members: MEMBERS } });
    if (url.includes('/org/invitations')) return Response.json({ data: { invitations: INVITATIONS, ttl_days: 21 } });
    if (url.includes('/org/audit')) return Response.json({ data: { rows: AUDIT } });
    throw new Error(`Permintaan tak terduga: ${url}`);
  });
}

function row(html: string, text: string): string {
  // Hanya baris tabel anggota; <li> sidebar (menu akun) juga memuat nama admin.
  const match = [...html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/g)].find(([markup]) => markup.includes(text));
  assert.ok(match, `Baris dengan ${text} harus dirender`);
  return match[0];
}

const renderMembers = () => renderNode(ROUTES.adminOrgMembers, createElement(AdminOrgMembersPage));

test('halaman anggota memakai chrome sidebar dengan nav Anggota aktif tunggal', async () => {
  await orgAdminSession();
  const html = renderMembers();
  assert.match(html, new RegExp(`href="${ROUTES.adminOrgMembers}"[^>]*aria-current="page"|aria-current="page"[^>]*href="${ROUTES.adminOrgMembers}"`), 'nav Anggota menunjuk halaman anggota dan aktif');
  const current = [...html.matchAll(/<a\b[^>]*aria-current="page"[^>]*>[\s\S]*?<\/a>/gu)];
  assert.equal(current.length, 1, 'hanya satu item nav aktif');
});

test('halaman anggota yang masih memuat tidak tampil sebagai daftar kosong', () => {
  const html = renderMembers();
  assert.match(html, /Memuat data organisasi/);
  assert.doesNotMatch(html, /Belum ada anggota|Belum ada kode undangan/);
});

test('galat memuat anggota menampilkan pesan galat dan Coba lagi, bukan daftar kosong', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('fetch failed'); });
  await store.loadOrgWorkspace();
  const html = renderMembers();
  assert.match(html, /Data organisasi gagal dimuat/);
  assert.match(html, /<button\b[^>]*>Coba lagi<\/button>/);
  assert.doesNotMatch(html, /Belum ada anggota|Belum ada kode undangan/);
});

test('aksi baris mengikuti peran: promosi untuk creator aktif, penurunan/pengeluaran untuk admin lain, diri sendiri tanpa aksi', async (t) => {
  await orgAdminSession();
  orgFetch(t.mock);
  await store.loadOrgWorkspace();
  const html = renderMembers();

  const creator = row(html, 'Creator Aktif');
  assert.match(creator, /aria-label="Jadikan Creator Aktif admin organisasi"/, 'creator aktif menawarkan promosi');
  assert.match(creator, /aria-label="Nonaktifkan Creator Aktif"/);
  assert.match(creator, /aria-label="Keluarkan Creator Aktif dari organisasi"/);
  assert.match(creator, />Pembuat survei<\/div><\/td>/, 'peran tampil sebagai label manusiawi');

  const other = row(html, 'Admin Lain');
  assert.match(other, /aria-label="Turunkan Admin Lain menjadi pembuat survei"/, 'admin lain menawarkan penurunan');
  assert.match(other, /aria-label="Keluarkan Admin Lain dari organisasi"/);
  assert.doesNotMatch(other, /Jadikan Admin Lain admin organisasi/, 'org_admin tidak dipromosikan lagi');

  const self = row(html, 'Admin Organisasi');
  assert.match(self, />Anda</, 'baris diri sendiri ditandai');
  assert.match(self, /disabled[^>]*aria-label="Keluarkan Admin Organisasi dari organisasi"|aria-label="Keluarkan Admin Organisasi dari organisasi"[^>]*disabled/, 'pengeluaran diri sendiri nonaktif');
  assert.doesNotMatch(self, /aria-label="Turunkan Admin Organisasi/, 'penurunan diri sendiri tidak ditawarkan');
});

test('halaman anggota memuat undangan dengan masa berlaku dari server dan kode aktif dapat disalin', async (t) => {
  await orgAdminSession();
  orgFetch(t.mock);
  await store.loadOrgWorkspace();
  const html = renderMembers();
  assert.match(html, /Setiap kode berlaku 21 hari/);
  assert.match(html, /aria-label="Salin kode undangan ORG-KODE-1"/);
});

test('dashboard organisasi menautkan unduhan CSV audit dan tidak lagi merender tabel anggota', async (t) => {
  await orgAdminSession();
  orgFetch(t.mock);
  await store.loadOrgWorkspace();
  const html = renderNode(ROUTES.adminOrg, createElement(AdminOrgPage));
  assert.match(html, /href="\/api\/v1\/org\/audit\/export"/, 'log audit menawarkan unduhan CSV');
  assert.doesNotMatch(html, /Belum ada anggota|Jadikan .* admin organisasi/, 'manajemen anggota hanya hidup di halaman anggota');
  assert.match(html, /Log audit organisasi/);
  assert.match(html, /aria-label="Lihat detail audit oa_1"/, 'log audit organisasi menawarkan detail metadata');
  assert.match(html, /href="\/privacy\?org=org_contoh"/, 'footer ruang org_admin membawa konteks organisasi');
  assert.doesNotMatch(html, /href="\/privacy"/, 'tautan privasi org_admin tidak boleh jatuh ke picker generik');
});