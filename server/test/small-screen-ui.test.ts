import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { compile } from 'tailwindcss';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime.js';
import { PathnameContext, SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime.js';
import { CardAction } from '../../src/components/ui/card.tsx';
import { Tabs, TabsList, TabsTrigger } from '../../src/components/ui/tabs.tsx';
import { ToastProvider } from '../../src/components/Toast.tsx';
import { AdminAccountsPage } from '../../src/screens/Admin.tsx';
import { CombinedSummaryItemCard } from '../../src/screens/CreatorData.tsx';
import { SurveyWorkspaceChrome } from '../../src/screens/creator-workspace.tsx';
import * as store from '../../src/lib/store.ts';
import type { BootstrapData } from '../../src/lib/api.ts';
import { surveys, versions } from '../../src/lib/fixtures/surveys.ts';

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

/* ---------------- T6: aksi kartu ---------------- */

async function css(classes: string): Promise<string> {
  const theme = GLOBALS.slice(GLOBALS.indexOf('@theme {'), GLOBALS.indexOf('\n}', GLOBALS.indexOf('@theme {')) + 2);
  const { build } = await compile(`${theme}
@theme inline { --color-muted: var(--color-n100); --color-muted-foreground: var(--color-ink-muted); --color-foreground: var(--color-ink); --container-md: 28rem; }
@tailwind utilities;`);
  return build(classes.split(/\s+/u));
}

const classOf = (node: ReactElement) => /class="([^"]*)"/u.exec(renderToStaticMarkup(node))?.[1]?.replaceAll('&amp;', '&') ?? '';

test('T6: aksi kartu turun ke bawah judul ketika kartunya sempit', async () => {
  const stacked = await css(classOf(createElement(CardAction)));
  const rules = stacked.slice(stacked.indexOf('@container card-header (width < 28rem)'));
  assert.match(rules, /grid-column(?:-start)?: 1/u, 'aksi mulai dari kolom pertama');
  assert.match(rules, /grid-row-start: 3/u, 'aksi berada di bawah judul dan keterangan');
  // Ikon KPI bukan tombol: tetap di pojok kartu.
  assert.doesNotMatch(await css(classOf(createElement(CardAction, { stack: false }))), /@container card-header/u);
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
  const survey = { ...surveys[0]!, id: 's_uji', owner_id: 'u_uji' };
  await session('creator', { surveys: [survey], versions: [{ ...versions[0]!, survey_id: 's_uji' }] });
  const html = render(createElement(SurveyWorkspaceChrome, { id: 's_uji', activeTab: 'share' }), '/creator/surveys/s_uji/share');
  const chrome = /data-survey-workspace="chrome" class="([^"]*)"/u.exec(html)![1]!;
  assert.match(await css(chrome), /@media \(max-height:\s*500px\) \{[^}]*position: static;/u);
  assert.match(chrome, /(?:^|\s)sticky(?:\s|$)/u, 'tetap menempel pada layar yang cukup tinggi');
});
