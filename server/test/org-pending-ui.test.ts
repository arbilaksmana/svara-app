import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime.js';
import { PathnameContext, SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime.js';
import { ToastProvider } from '../../src/components/Toast.tsx';
import { Shell } from '../../src/components/Shell.tsx';
import { EvidencePreviewContent, OrgEvidencePage } from '../../src/screens/OrgEvidence.tsx';
import * as store from '../../src/lib/store.ts';
import { ROUTES } from '../../src/lib/routes.ts';
import type { BootstrapData, OrgEvidenceCounts } from '../../src/lib/api.ts';
import type { Account, OrgGuardianEvidence } from '../../src/lib/types.ts';

const unexpectedNavigation = () => { throw new Error('Render tidak boleh melakukan navigasi'); };
const router = {
  back: unexpectedNavigation, forward: unexpectedNavigation, refresh: unexpectedNavigation,
  hmrRefresh: unexpectedNavigation, push: unexpectedNavigation, replace: unexpectedNavigation,
  prefetch: unexpectedNavigation, bfcacheId: 'test',
};

function render(node: ReactNode, pathname = ROUTES.adminOrgEvidence): string {
  return renderToStaticMarkup(
    createElement(AppRouterContext.Provider, { value: router },
      createElement(PathnameContext.Provider, { value: pathname },
        createElement(SearchParamsContext.Provider, { value: new URLSearchParams() },
          createElement(ToastProvider, null, node)))),
  );
}

const ORG_ADMIN = {
  id: 'u_orgadmin_uji', display_name: 'Admin Uji', email: 'orgadmin-uji@svara.local',
  role: 'org_admin', status: 'active', organization_id: 'org_smk',
} as const satisfies Account & { email: string };

function bootstrapData(): BootstrapData {
  return {
    account: ORG_ADMIN,
    surveys: [], versions: [], profiles: [], notices: [], surveyProfiles: {}, questions: [], options: [], invitations: [],
    publicLinks: [], assignments: [], settings: {}, grants: [], accounts: [], organizations: [], auditLogs: [],
    integrationEvents: [], dataRequests: [], serverTime: '2026-11-21T00:00:00Z',
  };
}

async function signIn(mock: TestContext['mock'], pendingCounts?: { evidencePending: number; dataRequestsPending: number }): Promise<void> {
  mock.method(globalThis, 'fetch', async (input: unknown) => {
    const url = String(input);
    if (url.includes('/org/pending-counts') && pendingCounts) return Response.json({ data: pendingCounts });
    return Response.json({ data: bootstrapData() });
  });
  await store.refreshBootstrap();
}

test('SSR sidebar organisasi menampilkan badge pending numerik dan menyembunyikan count nol', async (t) => {
  await signIn(t.mock, { evidencePending: 3, dataRequestsPending: 0 });
  await store.loadOrgPendingCounts();
  const html = render(createElement(Shell, { kind: 'admin', title: 'Bukti pendukung', children: 'isi' }), ROUTES.adminOrgEvidence);
  const nav = /<nav\b[^>]*aria-label="Navigasi organisasi"[^>]*>[\s\S]*?<\/nav>/.exec(html)?.[0] ?? '';
  assert.ok(nav, 'halaman organisasi harus memakai sidebar organisasi');
  const items = [...nav.matchAll(/<li\b[^>]*data-slot="sidebar-menu-item"[^>]*>[\s\S]*?<\/li>/g)].map(([item]) => item);
  const evidence = items.find((item) => item.includes('Bukti pendukung')) ?? '';
  const requests = items.find((item) => item.includes('Permintaan data')) ?? '';
  assert.ok(evidence, 'nav harus memuat entri bukti pendukung');
  assert.ok(requests, 'nav harus memuat entri permintaan data');
  assert.match(evidence, /aria-label="3 menunggu"/);
  assert.match(evidence, />3<\/div>/);
  assert.doesNotMatch(requests, /data-slot="sidebar-menu-badge"/, 'count nol tidak merender badge');
  assert.doesNotMatch(requests, /aria-label="0 menunggu"/);
});

test('SSR filter evidence memakai count per status dari server pada label', async (t) => {
  await signIn(t.mock);
  const counts: OrgEvidenceCounts = { self_attested: 3, verified: 2, rejected: 1, pending: 4, all: 10 };
  const html = render(createElement(OrgEvidencePage, { initialEvidence: [], initialCounts: counts }));
  assert.match(html, /Menunggu tinjauan \(3\)/);
});

function previewRow(overrides: Partial<OrgGuardianEvidence> = {}): OrgGuardianEvidence {
  return {
    consent_id: 'c_previewimage',
    survey_id: 's_demo1',
    survey_title: 'Survei pratinjau',
    basis: 'Persetujuan wali',
    recorded_at: '2026-11-21T01:00:00Z',
    guardian_evidence_status: 'self_attested',
    guardian_evidence_ref: 'Pernyataan pemohon',
    guardian_evidence_file: 'surat-bukti.png',
    guardian_evidence_mime: 'image/png',
    guardian_evidence_size: 128,
    guardian_evidence_uploaded_at: '2026-11-21T01:01:00Z',
    guardian_evidence_reviewed_by: null,
    guardian_evidence_reviewed_at: null,
    guardian_evidence_review_note: null,
    has_file: true,
    ...overrides,
  };
}

const previewCounts: OrgEvidenceCounts = { self_attested: 1, verified: 0, rejected: 0, pending: 0, all: 1 };

test('SSR baris berkas evidence memakai tombol pratinjau dan thumbnail 32px', async (t) => {
  await signIn(t.mock);
  const row = previewRow();
  const html = render(createElement(OrgEvidencePage, { initialEvidence: [row], initialCounts: previewCounts }));

  assert.match(html, /aria-label="Lihat pratinjau berkas surat-bukti\.png"/u);
  assert.ok(html.includes('src="/api/v1/org/guardian-evidence/c_previewimage/file"'), 'thumbnail tetap memakai URL berkas tersaji');
  assert.match(html, /width="32"/u);
  assert.match(html, /height="32"/u);
});

test('SSR konten dialog preview gambar memakai img ukuran penuh dengan URL preview inline', () => {
  const html = render(createElement(EvidencePreviewContent, { row: previewRow() }));

  assert.ok(
    html.includes('src="/api/v1/org/guardian-evidence/c_previewimage/file?preview=1"'),
    'gambar ukuran penuh harus memakai URL preview inline',
  );
  assert.match(html, /alt="Pratinjau ukuran penuh surat-bukti\.png"/u);
  assert.match(html, /Catatan pemohon: Pernyataan pemohon/u);
});

test('SSR konten preview PDF menyediakan tautan tab baru dengan URL preview inline', () => {
  const row = previewRow({
    consent_id: 'c_previewpdf',
    guardian_evidence_file: 'surat-bukti.pdf',
    guardian_evidence_mime: 'application/pdf',
  });
  const html = render(createElement(EvidencePreviewContent, { row }));

  assert.doesNotMatch(html, /<img\b/u, 'PDF tidak dirender sebagai gambar');
  assert.match(html, /PDF tidak ditampilkan di dalam dialog/u);
  assert.ok(
    html.includes('href="/api/v1/org/guardian-evidence/c_previewpdf/file?preview=1"'),
    'tautan tab baru PDF harus memakai URL preview inline',
  );
  assert.match(html, /target="_blank"/u);
  assert.match(html, />Buka di tab baru<\/a>/u);
  assert.ok(html.includes('href="/api/v1/org/guardian-evidence/c_previewpdf/file"'), 'tautan unduhan tetap tanpa preview');
});
