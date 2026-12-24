import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime.js';
import { PathnameContext, SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime.js';
import { OrgSummaryPage } from '../../src/screens/OrgSummary.tsx';
import { ToastProvider } from '../../src/components/Toast.tsx';
import { ROUTES } from '../../src/lib/routes.ts';
import * as api from '../../src/lib/api.ts';
import * as store from '../../src/lib/store.ts';
import type { BootstrapData, OrgStats } from '../../src/lib/api.ts';
import type { OrgAuditRow, OrgMember, OrgProfile } from '../../src/lib/types.ts';

const router = {
  back: () => {}, forward: () => {}, refresh: () => {}, hmrRefresh: () => {}, push: () => {}, replace: () => {},
  prefetch: () => {}, bfcacheId: 'test',
};

/** Sesi org_admin dari bootstrap nyata-shape agar chrome sidebar organisasi teruji. */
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

function render(node: ReactNode): string {
  return renderToStaticMarkup(
    createElement(AppRouterContext.Provider, { value: router },
      createElement(PathnameContext.Provider, { value: ROUTES.adminOrgSummary },
        createElement(SearchParamsContext.Provider, { value: new URLSearchParams() },
          createElement(ToastProvider, null, node)))),
  );
}

const renderSummary = () => render(createElement(OrgSummaryPage));

const PROFILE: OrgProfile = {
  id: 'org_contoh', organization_name: 'SMK Contoh', organization_type: 'school',
  policy_url: 'https://contoh.test/privasi', terms_url: 'https://contoh.test/ketentuan', retention_days: 365,
  data_request_contact: 'dpo@contoh.test', cross_border_transfer: null, notice_version: '1.0',
};
const MEMBERS: OrgMember[] = [
  { id: 'u_creator', email: 'creator@contoh.test', display_name: 'Creator Aktif', role: 'creator', status: 'active', created_at: '2026-11-01T01:00:00Z' },
  { id: 'u_orgadmin', email: 'orgadmin@contoh.test', display_name: 'Admin Organisasi', role: 'org_admin', status: 'active', created_at: '2026-11-01T01:00:00Z' },
];
const AUDIT: OrgAuditRow[] = [
  { id: 'oa_1', at: '2026-11-12T03:00:00Z', actor: 'u_creator', action: 'Ubah profil', object: 'org_contoh', outcome: 'berhasil' },
];

/** Angka berbeda dari seed mana pun: KPI yang muncul harus berasal dari respons server. */
const ORG_STATS: OrgStats = {
  surveys: 7,
  published: 5,
  drafts: 2,
  responses: 321,
  members: 4,
  evidencePending: 3,
  chart: [
    { point: '2026-11-25', responses: 300 },
    { point: '2026-11-26', responses: 21 },
  ],
  perSurvey: [
    { id: 's_uji1', title: 'Survei Kebiasaan Membaca', status: 'published', responses: 300 },
    { id: 's_uji2', title: 'Survei Draf Uji', status: 'draft', responses: 21 },
  ],
};

/** Fetch organisasi: buku kerja + statistik; catat URL agar pemilihan rentang ikut teruji. */
function orgFetch(mockFetch: (url: string) => Promise<Response>): void {
  globalThis.fetch = (async (input: string | URL | Request) => mockFetch(String(input))) as typeof fetch;
}

function readyFetch(urls: string[] = []): void {
  orgFetch(async (url) => {
    urls.push(url);
    if (url.includes('/org/profile')) return Response.json({ data: { source: 'organization', profile: PROFILE, notices: [] } });
    if (url.includes('/org/members')) return Response.json({ data: { members: MEMBERS } });
    if (url.includes('/org/invitations')) return Response.json({ data: { invitations: [], ttl_days: 21 } });
    if (url.includes('/org/audit')) return Response.json({ data: { rows: AUDIT } });
    if (url.includes('/org/stats')) return Response.json({ data: ORG_STATS });
    throw new Error(`Permintaan tak terduga: ${url}`);
  });
}

test('halaman ringkasan organisasi memakai chrome sidebar dengan nav Ringkasan aktif tunggal', async () => {
  await orgAdminSession();
  const html = renderSummary();
  assert.ok(html.includes('Navigasi organisasi'), html);
  assert.match(html, /href="\/admin\/org\/ringkasan"[^>]*aria-current="page"|aria-current="page"[^>]*href="\/admin\/org\/ringkasan"/u, 'nav Ringkasan menunjuk halaman ini dan aktif');
  const current = [...html.matchAll(/<a\b[^>]*aria-current="page"[^>]*>[\s\S]*?<\/a>/gu)];
  assert.equal(current.length, 1, 'hanya satu item nav aktif');
  assert.match(html, /Memuat ringkasan organisasi/, 'state awal adalah loading, bukan angka kosong');
});

test('ringkasan organisasi yang memuat tidak tampil sebagai KPI nol atau daftar kosong', () => {
  const html = renderSummary();
  assert.match(html, /Memuat ringkasan organisasi/);
  assert.doesNotMatch(html, /Survei organisasi|Total respons final|Anggota aktif|Bukti menunggu tinjauan/);
  assert.doesNotMatch(html, /NaN|Infinity|undefined/);
});

test('galat memuat statistik menampilkan pesan galat dan Coba lagi, bukan KPI palsu', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('fetch failed'); });
  await Promise.all([store.loadOrgWorkspace(), store.loadOrgStats()]);
  const html = renderSummary();
  assert.match(html, /Ringkasan organisasi gagal dimuat/);
  assert.match(html, /<button\b[^>]*>Coba lagi<\/button>/);
  assert.doesNotMatch(html, /Survei organisasi|Total respons final|Anggota aktif/);
});

test('ringkasan berhasil hanya merender angka dari respons server beserta grafik dan aktivitas', async () => {
  await orgAdminSession();
  readyFetch();
  await Promise.all([store.loadOrgWorkspace(), store.loadOrgStats()]);
  const html = renderSummary();

  assert.doesNotMatch(html, /gagal dimuat|Memuat ringkasan organisasi/);
  for (const value of [ORG_STATS.surveys, ORG_STATS.responses, ORG_STATS.members, ORG_STATS.evidencePending]) {
    assert.match(html, new RegExp(`>${value}<`, 'u'), `KPI ${value} harus berasal dari respons server`);
  }
  assert.doesNotMatch(html, /NaN|Infinity|undefined/);

  // Grafik tren: kalimat aksesibel memuat total dan setiap titik dari deret server.
  assert.match(html, /role="img" aria-label="Respons 30 hari terakhir \(total 321\): 25\/11 300, 26\/11 21\."/u);
  // Grafik per survei memakai judul survei organisasi sendiri.
  assert.match(html, /aria-label="Respons per survei: Survei Kebiasaan Membaca 300, Survei Draf Uji 21\."/u);
  // Aktivitas terakhir memetakan aktor ke nama anggota dan hasilnya ke lencana.
  assert.match(html, /Ubah profil — org_contoh/u);
  assert.match(html, /Creator Aktif/u);
  assert.match(html, /href="\/admin\/org"[^>]*>Lihat log audit</u);
  // Seluruh kartu KPI yang tertaut mengarah ke halaman lingkup organisasi.
  assert.match(html, /href="\/creator\/org"/u);
  assert.match(html, /href="\/admin\/org\/anggota"/u);
  assert.match(html, /href="\/admin\/org\/evidence"/u);
});

test('objek panjang tanpa spasi di Aktivitas terakhir turun baris, tidak melebarkan halaman', async () => {
  await orgAdminSession();
  const object = 'Panjang'.repeat(28);
  orgFetch(async (url) => {
    if (url.includes('/org/profile')) return Response.json({ data: { source: 'organization', profile: PROFILE, notices: [] } });
    if (url.includes('/org/members')) return Response.json({ data: { members: MEMBERS } });
    if (url.includes('/org/invitations')) return Response.json({ data: { invitations: [], ttl_days: 21 } });
    if (url.includes('/org/audit')) return Response.json({ data: { rows: [{ ...AUDIT[0]!, object }] } });
    return Response.json({ data: ORG_STATS });
  });
  await Promise.all([store.loadOrgWorkspace(), store.loadOrgStats()]);
  assert.match(renderSummary(), new RegExp(`<p class="[^"]*wrap-anywhere[^"]*">Ubah profil — ${object}`, 'u'));
});

test('ringkasan tanpa survei menampilkan pesan kosong pada grafik per survei', async () => {
  await orgAdminSession();
  orgFetch(async (url) => {
    if (url.includes('/org/profile')) return Response.json({ data: { source: 'organization', profile: PROFILE, notices: [] } });
    if (url.includes('/org/members')) return Response.json({ data: { members: MEMBERS } });
    if (url.includes('/org/invitations')) return Response.json({ data: { invitations: [], ttl_days: 21 } });
    if (url.includes('/org/audit')) return Response.json({ data: { rows: [] } });
    if (url.includes('/org/stats')) {
      return Response.json({ data: { ...ORG_STATS, surveys: 0, published: 0, drafts: 0, responses: 0, chart: [], perSurvey: [] } });
    }
    throw new Error(`Permintaan tak terduga: ${url}`);
  });
  await Promise.all([store.loadOrgWorkspace(), store.loadOrgStats()]);
  const html = renderSummary();
  assert.match(html, /Belum ada survei untuk ditampilkan/);
  assert.match(html, /Belum ada data respons untuk rentang ini/);
  assert.match(html, /Belum ada aktivitas tercatat/);
  assert.doesNotMatch(html, /NaN|Infinity|undefined/);
});

test('orgStats mengirim rentang yang dipilih di query', async (t) => {
  const urls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    urls.push(String(input));
    return Response.json({ data: ORG_STATS });
  });
  await api.orgStats('7d');
  await api.orgStats();
  assert.deepEqual(urls, ['/api/v1/org/stats?range=7d', '/api/v1/org/stats?range=30d']);
});

test('mengganti rentang memuat ulang deret dan total mengikuti respons baru', async () => {
  await orgAdminSession();
  const urls: string[] = [];
  orgFetch(async (url) => {
    urls.push(url);
    if (url.includes('/org/profile')) return Response.json({ data: { source: 'organization', profile: PROFILE, notices: [] } });
    if (url.includes('/org/members')) return Response.json({ data: { members: MEMBERS } });
    if (url.includes('/org/invitations')) return Response.json({ data: { invitations: [], ttl_days: 21 } });
    if (url.includes('/org/audit')) return Response.json({ data: { rows: AUDIT } });
    if (url.includes('/org/stats')) {
      const range = new URL(url, 'http://localhost').searchParams.get('range');
      const chart = range === '7d'
        ? Array.from({ length: 7 }, (_, index) => ({ point: `2026-11-${20 + index}`, responses: 1 }))
        : ORG_STATS.chart;
      return Response.json({ data: { ...ORG_STATS, chart } });
    }
    throw new Error(`Permintaan tak terduga: ${url}`);
  });

  await store.loadOrgWorkspace();
  await store.loadOrgStats('7d');
  assert.match(renderSummary(), /Respons 30 hari terakhir \(total 7\)/u, 'label rentang tetap 30 hari pada SSR; total mengikuti deret baru');
  await store.loadOrgStats('6m');
  assert.match(renderSummary(), /Respons 30 hari terakhir \(total 321\)/u);
  assert.deepEqual(
    urls.filter((url) => url.includes('/org/stats')),
    ['/api/v1/org/stats?range=7d', '/api/v1/org/stats?range=6m'],
  );
});
