import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime.js';
import { PathnameContext, SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime.js';
import { ToastProvider } from '../components/Toast';
import { ApiError, downloadExport, type BootstrapData } from '../lib/api';
import { surveys, versions } from '../lib/fixtures/surveys';
import { refreshBootstrap } from '../lib/store';
import { ResultsPage } from './CreatorData';

test('Hasil offers one main Excel download and keeps the Technostress export under Format lain', async (t) => {
  const id = 'survey-export-test';
  const versionId = 'survey-export-v2';
  const account = {
    id: 'owner-export-test', display_name: 'Pemilik Uji', email: 'pemilik@example.test',
    role: 'creator', status: 'active', organization_id: 'org-export-test',
  } as const;
  const bootstrap: BootstrapData = {
    account,
    surveys: [{ ...surveys[0]!, id, owner_id: account.id, status: 'published', current_version_id: versionId }],
    versions: [
      { ...versions[0]!, id: 'survey-export-v1', survey_id: id, number: 1, status: 'closed', question_ids: [], published_at: '2026-10-01T00:00:00Z' },
      { ...versions[0]!, id: versionId, survey_id: id, number: 2, status: 'published', question_ids: [], published_at: '2026-11-01T00:00:00Z' },
    ],
    settings: { [id]: { allowResults: true, allowIndividual: true, consentRequired: 'tidak' } },
    profiles: [], notices: [], surveyProfiles: {}, questions: [], options: [], invitations: [], publicLinks: [], assignments: [],
    grants: [], accounts: [], organizations: [], auditLogs: [], integrationEvents: [], dataRequests: [], serverTime: '2026-11-21T00:00:00Z',
  };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: bootstrap }));
  await refreshBootstrap();
  const router = {
    back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, prefetch() {}, bfcacheId: 'test',
  };
  const html = renderToStaticMarkup(
    createElement(AppRouterContext.Provider, { value: router },
      createElement(PathnameContext.Provider, { value: `/creator/surveys/${id}/results` },
        createElement(SearchParamsContext.Provider, { value: new URLSearchParams() },
          createElement(ToastProvider, null, createElement(ResultsPage, { id }))))),
  );
  for (const label of ['Unduh CSV', 'Unduh kodebook']) {
    const button = new RegExp(`<button\\b[^>]*aria-label="${label}"[^>]*>`).exec(html)?.[0];
    assert.ok(button, `Tombol ${label} harus punya nama yang dapat diakses`);
    assert.match(button, /\bdisabled=""/, 'Unduhan menunggu ringkasan');
  }
  const [main, otherFormats] = html.split('<details>');
  assert.match(main!, /<button\b[^>]*\bdisabled=""[^>]*>(?:(?!<\/button>).)*Unduh Excel<\/button>/);
  assert.doesNotMatch(main!, /Unduh untuk impor Technostress/);
  assert.match(otherFormats!, /^<summary\b[^>]*>Format lain<\/summary>.*Unduh untuk impor Technostress.*<\/details>/);
  assert.match(otherFormats!, /Likert skala 1 sampai 5 dan esai.*Nama responden wajib diisi/);
  assert.match(html, /<label for="ekspor-versi-excel"[^>]*>Versi untuk Excel<\/label>/);
});

test('download client sends the selected format and Excel version without changing CSV or codebook', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('file'));
  const context = { recipient: 'Tim uji', purpose: 'Pemeriksaan hasil' };
  const formats = [
    ['xlsx_general', context, 'version=versi%201&format=xlsx_general', 'versi 1', 'xlsx'],
    ['xlsx', context, 'version=versi%201&format=xlsx', 'versi 1', 'xlsx'],
    ['csv', context, 'format=csv', undefined, 'csv'],
    ['codebook', undefined, 'format=codebook', undefined, 'md'],
  ] as const;
  for (const [format, exportContext, query, version, extension] of formats) {
    const { blob, filename } = await downloadExport('survei-uji', format, exportContext, version);
    assert.equal(filename, `ekspor-survei-uji.${extension}`);
    assert.equal(await blob.text(), 'file');
    assert.deepEqual(fetch.mock.calls.at(-1)?.arguments, [
      `/api/v1/surveys/survei-uji/export?${query}`,
      {
        credentials: 'same-origin',
        headers: {
          'X-Svara-Client': 'web',
          ...(exportContext ? { 'X-Export-Recipient': 'Tim uji', 'X-Export-Purpose': 'Pemeriksaan hasil' } : {}),
        },
      },
    ]);
  }
});

test('Technostress failure preserves the API message and does not request a different format', async (t) => {
  const error = 'Survei ini tidak memiliki pertanyaan yang cocok dengan template Technostress.';
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
    code: 'xlsx_incompatible_instrument',
    error,
  }, { status: 409 }));
  await assert.rejects(downloadExport('survei-uji', 'xlsx'), (thrown) => (
    thrown instanceof ApiError && thrown.status === 409 && thrown.message === error
  ));
  assert.equal(fetch.mock.callCount(), 1);
});
