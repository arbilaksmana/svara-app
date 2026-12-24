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

