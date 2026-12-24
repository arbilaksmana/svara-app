import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime.js';
import { PathnameContext, SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime.js';
import type { ColumnDef } from '@tanstack/react-table';
import { AccessDenied } from '../../src/components/AccessDenied.tsx';
import { AdminShell, ORG_NAV_GROUPS } from '../../src/components/AdminSidebar.tsx';
import { DataTable } from '../../src/components/data-table.tsx';
import { ToastProvider } from '../../src/components/Toast.tsx';
import ErrorPage from '../../src/app/error.tsx';
import { AdminAccountsPage } from '../../src/screens/admin/AdminAccounts.tsx';
import { AdminAuditPage } from '../../src/screens/admin/AdminAudit.tsx';
import { AdminIntegrationPage } from '../../src/screens/admin/AdminIntegration.tsx';
import { StatCard } from '../../src/screens/admin/admin-ui.tsx';
import { formatBytes, formatPlainDate } from '../../src/lib/summary.ts';
import { CombinedSummaryItemCard, ResponsesPaginationControl } from '../../src/screens/CreatorData.tsx';
import { CreatorListPage } from '../../src/screens/CreatorCore.tsx';
import { SusunPage } from '../../src/screens/CreatorSusun.tsx';
import { IntegrationDocsPage } from '../../src/screens/IntegrationDocs.tsx';
import { HomePage } from '../../src/screens/Landing.tsx';
import { OrgEvidencePage } from '../../src/screens/OrgEvidence.tsx';
import { OrgSurveysPage } from '../../src/screens/OrgSurveys.tsx';
import { LoginPage } from '../../src/screens/Public.tsx';
import { RespondentNoticeSection, UnsentAttemptChoice } from '../../src/screens/Respondent.tsx';
import * as store from '../../src/lib/store.ts';
import type { BootstrapData } from '../../src/lib/api.ts';
import { surveys, versions } from '../../src/lib/fixtures/surveys.ts';

const SURVEY = { ...surveys[0]!, owner_id: 'u_uji', id: 's_uji' };
const DRAFT = { ...versions[0]!, survey_id: 's_uji', status: 'draft', published_at: null };
const router = {
  back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, prefetch() {}, bfcacheId: 'test',
};

function render(node: ReactNode, pathname: string, query = ''): string {
  return renderToStaticMarkup(
    createElement(AppRouterContext.Provider, { value: router },
      createElement(PathnameContext.Provider, { value: pathname },
        createElement(SearchParamsContext.Provider, { value: new URLSearchParams(query) },
          createElement(ToastProvider, null, node)))),
  );
}

async function session(role: 'creator' | 'super_admin', extra: Partial<BootstrapData> = {}): Promise<void> {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({
    data: {
      account: { id: 'u_uji', display_name: 'Akun Uji', email: 'uji@contoh.test', role, status: 'active', organization_id: null },
      surveys: [], versions: [], profiles: [], notices: [], surveyProfiles: {}, questions: [], options: [],
      invitations: [], publicLinks: [], assignments: [], settings: {}, grants: [], accounts: [], organizations: [],
      auditLogs: [], integrationEvents: [], dataRequests: [], serverTime: '2026-12-24T00:00:00Z', ...extra,
    },
  })) as typeof fetch;
  try {
    await store.refreshBootstrap();
  } finally {
    globalThis.fetch = original;
  }
}

/** Tag pembuka elemen yang memuat teks `text` sebagai isi langsungnya. */
function tagAround(html: string, text: string): string {
  const at = html.indexOf(`>${text}`);
  assert.ok(at >= 0, `"${text}" harus tampil`);
  return html.slice(html.lastIndexOf('<', at), at + 1);
}

const hasClass = (tag: string, pattern: RegExp) => (/class="([^"]*)"/u.exec(tag)?.[1] ?? '').split(/\s+/u).some((name) => pattern.test(name));

/** `min-h-6` adalah 24 px, batas WCAG 2.5.8. */
const TALL_ENOUGH = /^min-h-(?:[6-9]|1\d|\[(?:2[4-9]|[3-9]\d)px\])$/u;

/* ---------------- T15 ---------------- */

test('T15: tombol halaman tabel boleh turun baris', () => {
  const columns: ColumnDef<{ id: string }>[] = [{ accessorKey: 'id', header: 'ID' }];
  const html = render(createElement(DataTable<{ id: string }, unknown>, { columns, data: [{ id: 'a' }], caption: 'Uji', emptyMessage: 'Kosong' }), '/');
  const button = html.lastIndexOf('<button', html.indexOf('aria-label="Halaman sebelumnya"'));
  const group = html.slice(html.lastIndexOf('<div', button), button);
  assert.ok(hasClass(group, /^flex-wrap$/u), group);
});

test('T15: tombol halaman daftar kartu admin boleh turun baris', async () => {
  await session('super_admin', {
    auditLogs: Array.from({ length: 11 }, (_, index) => ({
      id: `log_${index}`, actor: 'u_uji', action: 'Masuk', object: 'akun', outcome: 'berhasil', at: '2026-12-24T00:00:00Z',
    })) as never,
  });
  const html = render(createElement(AdminAuditPage), '/admin/audit');
  const label = html.indexOf('1–10 dari 11');
  assert.ok(label >= 0);
  const button = html.indexOf('<button', label);
  assert.ok(hasClass(html.slice(html.lastIndexOf('<div', button), button), /^flex-wrap$/u));
});

/* ---------------- T18 ---------------- */

test('T18: halaman "Akses ditolak" dan galat muat punya satu landmark main', () => {
  for (const html of [
    render(createElement(AccessDenied, { detail: 'uji' }), '/admin'),
    render(createElement(ErrorPage, { error: new Error('uji'), reset() {} }), '/admin'),
  ]) assert.equal([...html.matchAll(/<main[\s>]/gu)].length, 1);
});

test('T18: menu samping bernama dalam bahasa Indonesia dan nama kontrol memuat teks yang terlihat', async () => {
  await session('creator');
  const html = render(createElement(AdminShell, {
    pathname: '/admin/org', title: 'Organisasi', mainRef: { current: null }, navGroups: ORG_NAV_GROUPS,
    navBadges: { evidencePending: 3 }, brandLabel: 'Admin organisasi', children: 'isi',
  }), '/admin/org');
  assert.doesNotMatch(html, /Toggle Sidebar|mobile sidebar/u);
  assert.match(html, /Buka atau tutup menu/u);
  // WCAG 2.5.3: aria-label tidak boleh menggantikan nama dan email yang terlihat.
  assert.doesNotMatch(html, /aria-label="(?:Menu akun|Svara — )/u);
  assert.match(html, /Menu akun <\/span>/u);
  // aria-label tidak berlaku pada div tanpa peran, jadi keterangannya berupa teks.
  assert.doesNotMatch(html, /aria-label="3 menunggu"/u);
  assert.match(html, />3<span class="sr-only"> menunggu<\/span>/u);
  assert.match(html, /<aside[^>]*aria-label="Menu samping"/u);
  assert.doesNotMatch(readFileSync('src/components/ui/sidebar.tsx', 'utf8'), /Toggle Sidebar|>Sidebar<|Displays the/u);
});

test('T18: dua isian judul di halaman Susun bernama berbeda', async () => {
  await session('creator', { surveys: [{ ...SURVEY, title: 'Uji' }], versions: [DRAFT] as never });
  const html = render(createElement(SusunPage, { id: 's_uji' }), '/creator/surveys/s_uji/susun');
  assert.equal([...html.matchAll(/aria-label="Judul survei"/gu)].length, 1);
  assert.equal([...html.matchAll(/aria-label="Judul survei di bilah atas"/gu)].length, 1);
});

test('T18: nama tidak dipasang pada div tanpa peran, dan kolom aksi berkepala', async () => {
  await session('creator', { surveys: [{ ...SURVEY, title: 'Uji' }], versions: [DRAFT] as never });
  const lists = [render(createElement(CreatorListPage), '/creator'), render(createElement(OrgSurveysPage), '/creator/org')];
  for (const html of lists) {
    for (const [tag] of html.matchAll(/<div[^>]*aria-label=[^>]*>/gu)) assert.match(tag, / role="/u, tag);
    assert.doesNotMatch(html, /<th[^>]*><\/th>/u, 'kepala kolom tidak boleh kosong');
  }
  for (const file of ['OrgDataRequests', 'OrgEvidence', 'OrgMembers', 'OrgSurveys']) {
    assert.doesNotMatch(readFileSync(`src/screens/${file}.tsx`, 'utf8'), /header: (?:''|"")/u, file);
  }
});

/* ---------------- T19 ---------------- */

test('T19: tautan di kotak galat Masuk memakai warna teks utama', () => {
  const html = render(createElement(LoginPage), '/auth/login', 'error=TOKEN_EXPIRED');
  const tag = tagAround(html, 'Kirim ulang verifikasi email');
  assert.ok(hasClass(tag, /^text-ink$/u), tag);
  assert.ok(!hasClass(tag, /^(?:hover:)?text-action/u), tag);
});

test('T18: tabel akun pengelola dan akun personal bernama berbeda', async () => {
  await session('super_admin');
  const html = render(createElement(AdminAccountsPage), '/admin/accounts');
  const names = [...html.matchAll(/<caption[^>]*>([^<]+)</gu)].map((match) => match[1]!).filter((name) => name.startsWith('Akun'));
  assert.equal(names.length, 2);
  assert.equal(new Set(names).size, 2, names.join(' | '));
});

test('kartu angka yang sempit menyembunyikan ikon hiasan supaya tidak menimpa labelnya', () => {
  const html = render(createElement(StatCard, { label: 'Akses antarorganisasi aktif', value: 1, icon: 'i' }), '/admin/accounts');
  const action = /<div[^>]*data-slot="card-action"[^>]*>/u.exec(html)?.[0] ?? '';
  assert.ok(hasClass(action, /^@max-\[220px\]\/card:hidden$/u), action);
});

/* ---------------- T20 ---------------- */

test('T20: tombol dan tautan kecil punya tinggi minimal 24 px', async () => {
  await session('super_admin', {
    integrationEvents: [{
      id: 'e1', event_id: 'evt_1', type: 'survey.submitted', consumer: 'uji', status: 'delivered', attempts: 1,
      created_at: '2026-12-24T00:00:00Z', at: '2026-12-24T00:00:00Z',
    }] as never,
  });
  const accounts = render(createElement(AdminAccountsPage), '/admin/accounts');
  assert.ok(hasClass(tagAround(accounts, 'Lihat daftar'), TALL_ENOUGH));
  const events = render(createElement(AdminIntegrationPage), '/admin/integration');
  const details = [...events.matchAll(/<button[^>]*>Detail</gu)].map(([tag]) => tag);
  assert.ok(details.length > 0);
  for (const tag of details) assert.ok(hasClass(tag, TALL_ENOUGH) || hasClass(tag, /^h-(?:8|11)$/u), tag);
  const notes = [...events.matchAll(/<summary[^>]*>/gu)].map(([tag]) => tag);
  assert.equal(notes.length, 2);
  for (const tag of notes) assert.ok(hasClass(tag, /^py-1$/u), tag);
  const home = render(createElement(HomePage), '/');
  for (const text of ['Punya kode undangan?', 'Dokumentasi integrasi']) assert.ok(hasClass(tagAround(home, text), TALL_ENOUGH), text);
});

/* ---------------- T21 ---------------- */

test('T21: setiap blok kode dokumentasi integrasi bisa difokus dan bernama', () => {
  const html = render(createElement(IntegrationDocsPage), '/integration');
  const blocks = [...html.matchAll(/<pre[^>]*>/gu)].map(([tag]) => tag);
  assert.ok(blocks.length > 5);
  const names = blocks.map((tag) => {
    assert.match(tag, /tabindex="0"/iu);
    assert.match(tag, /role="region"/u);
    return /aria-label="([^"]+)"/u.exec(tag)?.[1];
  });
  assert.equal(new Set(names).size, blocks.length, 'nama tiap blok harus berbeda');
});

test('T21: setiap tabel dokumentasi integrasi yang bisa digulir juga bisa difokus dan bernama', () => {
  const html = render(createElement(IntegrationDocsPage), '/integration');
  const tables = [...html.matchAll(/<div[^>]*data-slot="table-container"[^>]*>/gu)].map(([tag]) => tag);
  assert.equal(tables.length, 6);
  const names = tables.map((tag) => {
    assert.match(tag, /tabindex="0"/iu);
    return /aria-label="([^"]+)"/u.exec(tag)?.[1];
  });
  assert.equal(new Set(names).size, 6, names.join(' | '));
});

/* ---------------- T22 ---------------- */

test('T22: setelah tombolnya hilang, fokus pindah ke konten utama halaman', () => {
  const focused: string[] = [];
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { getElementById: (id: string) => ({ focus: () => focused.push(id) }) },
  });
  try {
    const props = new Map<string, () => void>();
    // Pilihan responden dirender sekali untuk mengambil penangan tombol yang sebenarnya.
    const View = () => {
      const element = UnsentAttemptChoice({ token: 'tok_uji', onChoose: (choice) => focused.push(choice) }) as ReactElement<{ onResume: () => void }>;
      props.set('resume', element.props.onResume);
      return null;
    };
    renderToStaticMarkup(createElement(View));
    props.get('resume')!();
  } finally {
    if (original) Object.defineProperty(globalThis, 'document', original);
    else Reflect.deleteProperty(globalThis, 'document');
  }
  assert.deepEqual(focused, ['konten-utama', 'resume']);
});

test('T22: kode undangan baru dan hasil hapus akun menerima fokus', () => {
  const members = readFileSync('src/screens/OrgMembers.tsx', 'utf8');
  assert.match(members, /if \(freshInvitation\) freshCodeRef\.current\?\.focus\(\)/u);
  assert.match(members, /ref=\{freshCodeRef\}\s+tabIndex=\{-1\}/u);
  const deletion = readFileSync('src/screens/AccountDeletion.tsx', 'utf8');
  assert.match(deletion, /if \(result\) resultRef\.current\?\.focus\(\)/u);
  assert.match(deletion, /ref=\{resultRef\} tabIndex=\{-1\}/u);
});

/* ---------------- T23 ---------------- */

test('T23: antrean bukti dan profil organisasi tidak menampilkan ID mentah', () => {
  const html = render(createElement(OrgEvidencePage, {
    initialCounts: { self_attested: 0 } as never,
    initialEvidence: [{
      consent_id: 'c_mentah', survey_id: 's_uji', survey_title: 'Survei Kantin', basis: 'uji', recorded_at: '2026-12-01T02:00:00Z',
      guardian_evidence_status: 'verified', guardian_evidence_ref: null, guardian_evidence_file: null, guardian_evidence_mime: null,
      guardian_evidence_size: null, guardian_evidence_uploaded_at: null, guardian_evidence_reviewed_by: 'u_mentah',
      guardian_evidence_reviewed_at: '2026-12-02T02:00:00Z', guardian_evidence_review_note: null, has_file: false,
    }],
  }), '/admin/org/evidence');
  assert.match(html, /Survei Kantin/u);
  assert.doesNotMatch(html, /c_mentah|u_mentah/u);
  assert.doesNotMatch(readFileSync('src/screens/Org.tsx', 'utf8'), /Kode organisasi/u);
});

/* ---------------- T24 ---------------- */

test('T24: jumlah memakai pemisah ribuan dan tanggal pemberitahuan ditulis lengkap', () => {
  const summary = render(createElement(CombinedSummaryItemCard, {
    index: 0, showPresence: false,
    item: {
      question_id: 'q1', code: 'Q1', section: '', label: 'Uji', type: 'single_choice', required: true,
      answered: 1257, skipped: 1100, total: 2357, free_text_count: 0,
      options: [{ option_id: 'o1', label: 'Ya', value: 1, count: 1234 }], present_in: [1], changed: false, changed_at: null,
    } as never,
  }), '/creator');
  for (const text of ['Terjawab 1.257', 'Dilewati 1.100', 'Total 2.357', '>1.234<']) assert.ok(summary.includes(text), text);
  assert.match(render(createElement(StatCard, { label: 'Uji', value: 12345, icon: null }), '/admin'), />12\.345</u);
  assert.match(render(createElement(ResponsesPaginationControl, { shown: 1000, total: 1234, busy: false, onLoadMore() {} }), '/creator'), /Menampilkan 1\.000 dari 1\.234/u);
  assert.equal(formatPlainDate('2026-11-17'), '17 November 2026');
  assert.equal(formatPlainDate('segera'), 'segera');
  assert.match(render(createElement(RespondentNoticeSection, {
    notice: { version: 'N-1', effective_date: '2026-11-17', purpose: '', data_categories: '', recipients: '', retention_text: '', rights: '', child_data_text: '', module15_usage: '', contact: '' } as never,
    contact: null, privacyHref: '/privacy', identity: {} as never,
  }), '/s/uji'), /berlaku 17 November 2026/u);
});

test('T24: ukuran berkas memakai koma desimal, sejalan dengan titik pemisah ribuan', () => {
  assert.equal(formatBytes(1.5 * 1024 * 1024), '1,5 MB');
  assert.equal(formatBytes(2 * 1024 * 1024), '2,0 MB');
});

test('T24: tidak ada angka atau waktu yang diformat tanpa pemformat bersama', () => {
  const admin = readdirSync('src/screens/admin').map((name) => `admin/${name.replace(/\.tsx$/u, '')}`);
  assert.ok(admin.length >= 12);
  for (const file of ['AccountDeletion', 'Public', 'OrgPrivacyNoticePanel', 'CreatorData', ...admin]) {
    assert.doesNotMatch(readFileSync(`src/screens/${file}.tsx`, 'utf8'), /\.toLocale(?:Date|Time)?String\(/u, file);
  }
  assert.doesNotMatch(readFileSync('src/components/ui/chart.tsx', 'utf8'), /toLocaleString\(\)/u);
});

/* ---------------- Tabel ringkasan /admin ---------------- */

test('tabel per pembuat dan per survei di /admin menjadi kartu, tanpa lebar minimum pada layar sempit', () => {
  const admin = readFileSync('src/screens/admin/AdminSummary.tsx', 'utf8').replaceAll('\r\n', '\n');
  for (const name of ['creatorColumns', 'surveyColumns']) {
    assert.match(admin, new RegExp(`<DataTable\\n\\s+cards\\n\\s+columns=\\{${name}\\}`, 'u'), name);
    const start = admin.indexOf(`const ${name}`);
    assert.doesNotMatch(admin.slice(start, admin.indexOf('\n];', start)), /["' ]min-w-/u, name);
  }
});

/* ---------------- T20 dan T28: antrean bukti ---------------- */

test('T28: tombol keputusan bukti menyebut survei dan pengirimannya, berkasnya cukup tinggi', () => {
  const row = (consent_id: string, survey_title: string, recorded_at: string) => ({
    consent_id, survey_id: 's_uji', survey_title, basis: 'uji', recorded_at,
    guardian_evidence_status: 'self_attested', guardian_evidence_ref: null, guardian_evidence_file: 'surat.pdf',
    guardian_evidence_mime: 'application/pdf', guardian_evidence_size: 10, guardian_evidence_uploaded_at: null,
    guardian_evidence_reviewed_by: null, guardian_evidence_reviewed_at: null, guardian_evidence_review_note: null, has_file: true,
  });
  const html = render(createElement(OrgEvidencePage, {
    initialCounts: { self_attested: 3 } as never,
    initialEvidence: [
      row('c_1', 'Survei Kantin', '2026-12-01T02:00:00Z'),
      row('c_2', 'Survei Kantin', '2026-12-02T02:00:00Z'),
      row('c_3', 'Survei Kelas', '2026-12-01T02:00:00Z'),
    ] as never,
  }), '/admin/org/evidence');
  for (const verb of ['Verifikasi', 'Tolak']) {
    const names = [...html.matchAll(new RegExp(`aria-label="(${verb} bukti[^"]*)"`, 'gu'))].map((match) => match[1]!);
    assert.equal(names.length, 3);
    assert.equal(new Set(names).size, 3, names.join(' | '));
    assert.ok(names[0]!.includes('Survei Kantin') && names[2]!.includes('Survei Kelas'));
  }
  const file = html.indexOf('aria-label="Lihat pratinjau berkas');
  const button = html.slice(html.lastIndexOf('<button', file), html.indexOf('>', file) + 1);
  assert.ok(hasClass(button, TALL_ENOUGH), button);
  assert.match(button, /aria-label="[^"]*surat\.pdf · 1 KB"/u, 'nama tombol memuat teks yang terlihat');
});
