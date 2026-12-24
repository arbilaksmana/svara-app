import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { captureOwnerStack, createElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { compile } from 'tailwindcss';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime.js';
import { PathnameContext, SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime.js';
import type { ColumnDef } from '@tanstack/react-table';
import { DataTable } from '../../src/components/data-table.tsx';
import { CardAction, CardHeader } from '../../src/components/ui/card.tsx';
import { Tabs, TabsList, TabsTrigger } from '../../src/components/ui/tabs.tsx';
import { ToastProvider } from '../../src/components/Toast.tsx';
import { AdminAccountsPage } from '../../src/screens/admin/AdminAccounts.tsx';
import { AdminAuditPage } from '../../src/screens/admin/AdminAudit.tsx';
import { AdminIntegrationPage } from '../../src/screens/admin/AdminIntegration.tsx';
import { CreatorListPage } from '../../src/screens/CreatorCore.tsx';
import { CombinedSummaryItemCard, HistoryPage } from '../../src/screens/CreatorData.tsx';
import { OrgEvidencePage } from '../../src/screens/OrgEvidence.tsx';
import { OrgSurveysPage } from '../../src/screens/OrgSurveys.tsx';
import { AuditActor } from '../../src/screens/AuditDetail.tsx';
import { SurveyWorkspaceChrome } from '../../src/screens/creator-workspace.tsx';
import * as store from '../../src/lib/store.ts';
import type { BootstrapData } from '../../src/lib/api.ts';
import { surveys, versions } from '../../src/lib/fixtures/surveys.ts';

// Store mengisi ulang larik fixture ini di tempat, jadi barisnya disalin sebelum tes berjalan.
const SURVEY = { ...surveys[0]!, owner_id: 'u_uji', id: 's_uji' };
const VERSION = { ...versions[0]!, survey_id: 's_uji' };

const LONG = 'Panjang'.repeat(28);
const GLOBALS = readFileSync('src/app/globals.css', 'utf8');
const router = {
  back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, prefetch() {}, bfcacheId: 'test',
};

function render(node: ReactNode, pathname: string): string {
  return renderToStaticMarkup(
    createElement(AppRouterContext.Provider, { value: router },
      createElement(PathnameContext.Provider, { value: pathname },
        createElement(SearchParamsContext.Provider, { value: new URLSearchParams() },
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

/** Kelas elemen yang langsung membungkus teks panjang pertama. */
function classesAround(html: string, text: string): string[] {
  const found: string[] = [];
  for (let at = html.indexOf(text); at >= 0; at = html.indexOf(text, at + text.length)) {
    if (html.lastIndexOf('<', at) > html.lastIndexOf('>', at)) continue; // di dalam atribut
    const tag = html.slice(html.lastIndexOf('<', at), html.indexOf('>', html.lastIndexOf('<', at)));
    found.push(/class="([^"]*)"/u.exec(tag)?.[1] ?? '');
  }
  return found;
}

function assertLongTextWraps(html: string, where: string): void {
  const around = classesAround(html, LONG);
  assert.ok(around.length > 0, `${where}: teks panjang harus tampil`);
  for (const classes of around) assert.match(classes, /(?:^|\s)wrap-anywhere(?:\s|$)/u, `${where}: kata panjang harus boleh dipotong`);
}

/* ---------------- T5: teks panjang ---------------- */

test('T5: pertanyaan dan opsi panjang pada ringkasan hasil turun baris, tidak keluar kartu', () => {
  const html = render(createElement(CombinedSummaryItemCard, {
    index: 0, showPresence: false,
    item: {
      question_id: 'q1', code: 'Q1', section: '', label: LONG, type: 'single_choice', required: true,
      answered: 1, skipped: 0, total: 1, free_text_count: 0,
      options: [{ option_id: 'o1', label: LONG, value: 1, count: 1 }],
      present_in: [1], changed: false, changed_at: null,
    } as never,
  }), '/creator');
  assert.equal(classesAround(html, LONG).length, 2);
  assertLongTextWraps(html, 'ringkasan hasil');
});

test('T5: nama organisasi panjang di halaman Akun tampil utuh dan turun baris', async () => {
  await session('super_admin', {
    organizations: [{ id: 'org_panjang', name: LONG, type: 'school', status: 'active' }] as never,
  });
  assertLongTextWraps(render(createElement(AdminAccountsPage), '/admin/accounts'), 'kartu organisasi');
});

test('T5: nama pelaku yang panjang di log aktivitas turun baris', () => {
  const html = renderToStaticMarkup(createElement(AuditActor, { actor: 'u_uji', names: new Map([['u_uji', LONG]]) }));
  assertLongTextWraps(html, 'pelaku audit');
});

/* ---------------- T6: aksi kartu ---------------- */

async function css(classes: string): Promise<string> {
  const theme = GLOBALS.slice(GLOBALS.indexOf('@theme {'), GLOBALS.indexOf('\n}', GLOBALS.indexOf('@theme {')) + 2);
  const { build } = await compile(`${theme}
@theme inline { --color-muted: var(--color-n100); --color-muted-foreground: var(--color-ink-muted); --color-foreground: var(--color-ink); --container-md: 28rem; --container-2xl: 42rem; }
@tailwind utilities;`);
  return build(classes.split(/\s+/u));
}

const classOf = (node: ReactElement) => /class="([^"]*)"/u.exec(renderToStaticMarkup(node))?.[1]?.replaceAll('&gt;', '>').replaceAll('&amp;', '&') ?? '';

test('T6: aksi kartu turun ke bawah judul ketika kartunya sempit', async () => {
  const stacked = await css(classOf(createElement(CardAction)));
  const rules = stacked.slice(stacked.indexOf('@container card-header (width < 28rem)'));
  assert.match(rules, /grid-column(?:-start)?: 1/u, 'aksi mulai dari kolom pertama');
  assert.match(rules, /grid-row-start: 3/u, 'aksi berada di bawah judul dan keterangan');
  // Ikon KPI bukan tombol: tetap di pojok kartu.
  assert.doesNotMatch(await css(classOf(createElement(CardAction, { stack: false }))), /@container card-header/u);
});

test('T6: judul dan keterangan kartu tetap di kolom pertama, tidak bersebelahan saat aksi turun', async () => {
  const rules = await css(classOf(createElement(CardHeader)));
  assert.match(rules, /> ?:not\(\[data-slot=card-action\]\)[^{]*\{\s*grid-column-start: 1/u);
});

test('T6: daftar tab boleh turun baris dan tingginya ikut isi', () => {
  const html = renderToStaticMarkup(createElement(Tabs, null, createElement(TabsList, null, 'x')));
  const classes = /data-slot="tabs-list"[^>]*class="([^"]*)"|class="([^"]*)"[^>]*data-slot="tabs-list"/u.exec(html);
  const list = classes?.[1] ?? classes?.[2] ?? '';
  assert.match(list, /(?:^|\s)flex-wrap(?:\s|$)/u);
  assert.match(list, /(?:^|\s)max-w-full(?:\s|$)/u);
  assert.doesNotMatch(list, /\/tabs:h-9/u, 'tinggi tetap akan memotong baris kedua');
});

/* ---------------- T9: kontras tab ---------------- */

const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};

test('T9: teks tab yang tidak aktif cukup kontras di atas latar daftar tab', async () => {
  const html = renderToStaticMarkup(createElement(Tabs, { defaultValue: 'a' }, createElement(TabsList, null, createElement(TabsTrigger, { value: 'b' }, 'B'))));
  const trigger = /<button[^>]*class="([^"]*)"/u.exec(html)![1]!.split(' ').filter((name) => !name.includes(':') && name.startsWith('text-')).join(' ');
  const color = [...(await css(trigger)).matchAll(/^\s+color: ([^;]+);/gmu)].map((match) => match[1]!);
  assert.equal(color.length, 1);
  const token = /^var\((--color-[\w-]+)\)$/u.exec(color[0]!)?.[1];
  assert.ok(token, `warna tab harus token penuh tanpa transparansi, ternyata ${color[0]}`);
  const hex = (name: string) => new RegExp(`${name}: (#[0-9a-f]{6})`, 'u').exec(GLOBALS)![1]!;
  const ratio = (luminance(hex('--color-n100')) + 0.05) / (luminance(hex(token)) + 0.05);
  assert.ok(ratio >= 4.5, `kontras ${ratio.toFixed(2)}:1`);
});

/* ---------------- T10: tanda fokus editor ---------------- */

test('T10: tidak ada aturan CSS yang menghapus garis fokus editor teks', () => {
  for (const [, selector, body] of GLOBALS.matchAll(/([^{}]*ProseMirror[^{}]*)\{([^{}]*)\}/gu)) {
    assert.doesNotMatch(body!, /outline:\s*(?:none|0)/u, selector!.trim());
  }
});

/* ---------------- T14: kepala halaman survei ---------------- */

test('T14: kepala halaman survei ikut bergulir pada layar pendek', async () => {
  await session('creator', { surveys: [SURVEY], versions: [VERSION] });
  const html = render(createElement(SurveyWorkspaceChrome, { id: 's_uji', activeTab: 'share' }), '/creator/surveys/s_uji/share');
  const chrome = /data-survey-workspace="chrome" class="([^"]*)"/u.exec(html)![1]!;
  assert.match(await css(chrome), /@media \(max-height:\s*500px\) \{[^}]*position: static;/u);
  assert.match(chrome, /(?:^|\s)sticky(?:\s|$)/u, 'tetap menempel pada layar yang cukup tinggi');
});

/* ---------------- T7: tabel menjadi kartu ---------------- */

type Row = { title: string; status: string; owner: string };
const CARD_COLUMNS: ColumnDef<Row>[] = [
  { accessorKey: 'title', header: 'Judul', meta: { card: 'bare' }, cell: ({ row }) => row.original.title },
  { accessorKey: 'status', header: 'Status', meta: { card: 'bare' }, cell: ({ row }) => row.original.status },
  { accessorKey: 'owner', header: 'Pemilik', enableSorting: false, cell: ({ row }) => row.original.owner },
  { id: 'actions', header: 'Aksi', enableSorting: false, meta: { card: 'actions' }, cell: () => createElement('button', null, 'Cabut') },
];
const cardTable = (cards: boolean) => renderToStaticMarkup(createElement(DataTable<Row, unknown>, {
  columns: CARD_COLUMNS, data: [{ title: LONG, status: 'Terbit', owner: 'Dewi' }], caption: 'Uji', emptyMessage: 'Kosong', cards,
}));
const tag = (html: string, name: string, nth = 0) => [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, 'gu'))][nth]![0];
const classes = (markup: string) => (/class="([^"]*)"/u.exec(markup)?.[1] ?? '').replaceAll('&amp;', '&').replaceAll('&gt;', '>');

test('T7: tabel sempit menjadi kartu, tetapi pembaca layar tetap mengenalinya sebagai tabel', async () => {
  const html = cardTable(true);
  // display:block menghapus peran bawaan elemen tabel, jadi perannya harus tertulis.
  assert.match(tag(html, 'table'), /role="table"/u);
  assert.match(tag(html, 'thead'), /role="rowgroup"/u);
  assert.match(tag(html, 'tbody'), /role="rowgroup"/u);
  assert.match(tag(html, 'tr'), /role="row"/u);
  assert.match(tag(html, 'th'), /role="columnheader"/u);
  assert.match(tag(html, 'td'), /role="cell"/u);
  const narrow = async (name: string, nth = 0) => {
    const sheet = await css(classes(tag(html, name, nth)));
    const at = sheet.indexOf('@container data-table (width < 42rem)');
    assert.ok(at >= 0, `${name}: harus punya aturan untuk wadah sempit`);
    return sheet.slice(at);
  };
  assert.match(await narrow('table'), /display: block/u);
  assert.match(await narrow('tbody'), /display: flex/u);
  assert.match(await narrow('tr', 1), /display: flex/u);
  assert.match(await narrow('td'), /display: flex/u);
  assert.match(await narrow('td'), /white-space: normal/u);
});

test('T7: kartu memberi nama isian hanya pada data yang tidak jelas sendiri', () => {
  const cells = [...cardTable(true).matchAll(/<td\b[\s\S]*?<\/td>/gu)].map(([cell]) => cell);
  const label = (text: string) => new RegExp(`<span aria-hidden="true"[^>]*>${text}</span>`, 'u');
  assert.doesNotMatch(cells[0]!, label('Judul'));
  assert.doesNotMatch(cells[1]!, label('Status'));
  assert.match(cells[2]!, label('Pemilik'));
  assert.doesNotMatch(cells[3]!, label('Aksi'));
});

test('T7: tabel lain tidak berubah', () => {
  const html = cardTable(false);
  assert.doesNotMatch(html, /data-table|role="(?:table|row|cell)"/u);
});

test('T7: daftar survei creator menjadi kartu dengan judul utuh dan tanpa kolom aksi menempel', async () => {
  await session('creator', { surveys: [{ ...SURVEY, title: LONG }], versions: [VERSION] });
  const html = render(createElement(CreatorListPage), '/creator');
  assert.match(tag(html, 'table'), /role="table"/u);
  assert.match(tag(html, 'table'), /@2xl\/data-table:table-fixed/u, 'lebar minimum hanya berlaku dalam bentuk tabel');
  assert.doesNotMatch(html, /sticky right-0/u);
  const bareSlots = [...html.matchAll(/<span aria-hidden="true" class="([^"]*size-11[^"]*)"><\/span>/gu)];
  for (const [, names] of bareSlots) assert.match(names!, /(?:^|\s)hidden(?:\s|$)/u, 'slot kosong tidak memakan tempat pada kartu');
});

test('T7: riwayat versi menjadi kartu, tombol pengembalian tidak di luar layar', async () => {
  await session('creator', { surveys: [{ ...SURVEY }], versions: [VERSION] });
  const html = render(createElement(HistoryPage, { id: 's_uji' }), '/creator');
  assert.match(html, /Kembalikan ke versi ini/u);
  assert.match(tag(html, 'table'), /role="table"/u);
});

test('T7: nama pemilik yang panjang patah baris pada daftar survei organisasi', async () => {
  await session('creator', { surveys: [{ ...SURVEY, owner_id: LONG }], versions: [VERSION] });
  const html = render(createElement(OrgSurveysPage), '/creator/org');
  assert.match(html, new RegExp(`>${LONG}<`, 'u'), 'nama pemilik tampil utuh');
  assertLongTextWraps(html, 'pemilik survei');
});

test('T7: survei organisasi dan antrean bukti menampilkan judul utuh, status, lalu aksi pada kartu', async () => {
  await session('creator', { surveys: [{ ...SURVEY, title: LONG }], versions: [VERSION] });
  const list = render(createElement(OrgSurveysPage), '/creator/org');
  assertLongTextWraps(list.replaceAll(/ title="[^"]*"/gu, ''), 'survei organisasi');
  const evidence = render(createElement(OrgEvidencePage, {
    initialCounts: { self_attested: 1 } as never,
    initialEvidence: [{
      consent_id: 'c_uji', survey_id: 's_uji', survey_title: LONG, basis: 'uji', recorded_at: '2026-12-01T00:00:00Z',
      guardian_evidence_status: 'self_attested', guardian_evidence_ref: null, guardian_evidence_file: null, guardian_evidence_mime: null,
      guardian_evidence_size: null, guardian_evidence_uploaded_at: null, guardian_evidence_reviewed_by: null,
      guardian_evidence_reviewed_at: null, guardian_evidence_review_note: null, has_file: false,
    }],
  }), '/admin/org/evidence');
  assertLongTextWraps(evidence, 'antrean bukti');
  for (const html of [list, evidence]) {
    assert.match(tag(html, 'table'), /role="table"/u);
    assert.doesNotMatch(html, /sticky right-0/u);
  }
  const body = evidence.slice(evidence.indexOf('<tbody'));
  assert.ok(body.indexOf('Verifikasi bukti') > body.indexOf(LONG), 'judul dibaca sebelum tombol keputusan');
  assert.match(body, /<span class="@2xl\/data-table:hidden">Verifikasi<\/span>/u, 'pada kartu tombol keputusan bertulisan');
});

/* ---------------- T8: daftar ponsel berhalaman ---------------- */

test('T8: log audit dan event integrasi di ponsel dibagi per halaman', async () => {
  const at = '2026-12-01T00:00:00Z';
  await session('super_admin', {
    auditLogs: Array.from({ length: 25 }, (_, n) => ({ id: `al_${n}`, at, actor: 'u_uji', action: 'Uji', object: `obj_${n}`, outcome: 'berhasil' })) as never,
    integrationEvents: Array.from({ length: 25 }, (_, n) => ({
      id: `ie_${n}`, event_id: `ev_${n}`, type: 'survey.submitted', target: 'module_13', status: 'delivered', attempts: 1, at, simulated: true,
    })) as never,
  });
  for (const [page, path] of [[AdminAuditPage, '/admin/audit'], [AdminIntegrationPage, '/admin/integration']] as const) {
    const html = render(createElement(page), path);
    const list = [...html.matchAll(/<ul\b[^>]*>[\s\S]*?<\/ul>/gu)].map(([ul]) => ul).find((ul) => /Detail/u.test(ul));
    assert.ok(list, `${path}: daftar ponsel harus ada`);
    assert.equal((list.match(/<li\b/gu) ?? []).length, 10, `${path}: satu halaman berisi 10 kartu`);
    assert.match(html, /1–10 dari 25/u, `${path}: posisi dan jumlah terlihat`);
  }
});

test('kartu log audit mematahkan ID objek yang panjang agar halaman tidak bergeser di layar 320 px', async () => {
  const object = `itok_${'a'.repeat(31)}`;
  await session('super_admin', { auditLogs: [{ id: 'al_panjang', at: '2026-12-01T00:00:00Z', actor: 'u_uji', action: 'Uji', object, outcome: 'berhasil' }] as never });
  const html = render(createElement(AdminAuditPage), '/admin/audit');
  assert.match(html, new RegExp(`<div class="min-w-0 wrap-anywhere"><p[^>]*>Uji</p><p[^>]*><span[^>]*>${object}</span>`, 'u'));
});

/* ---------------- T2: tombol pemicu dialog di dalam tabel ---------------- */

test('T2: isi sel tidak dipasang sebagai komponen, jadi tombolnya bertahan saat kolom dibuat ulang', () => {
  const owners: string[] = [];
  const look = () => {
    owners.push(captureOwnerStack() ?? '');
    return 'isi';
  };
  const Halaman = () => createElement(DataTable<{ id: string }, unknown>, {
    columns: [{ id: 'aksi', header: look, cell: look }], data: [{ id: 'a' }], caption: 'Uji', emptyMessage: 'Kosong',
  });
  renderToStaticMarkup(createElement(Halaman));
  assert.ok(owners.length >= 2, 'judul dan sel harus dirender');
  assert.ok(owners.some((stack) => stack.includes('Halaman')), 'jejak pemilik harus terbaca');
  for (const stack of owners) {
    assert.doesNotMatch(stack, /DataTable/u, 'fungsi kolom yang baru akan membongkar tombol pemicu, lalu fokus hilang saat dialog ditutup');
  }
});
