import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime.js';
import { PathnameContext, SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime.js';
import { closeTestDatabase, lockTestDatabase, resetTestDatabase } from './test-db.ts';
import { AdminOrgPage } from '../../src/screens/Org.tsx';
import { AuditDetailContent } from '../../src/screens/AuditDetail.tsx';
import { ToastProvider } from '../../src/components/Toast.tsx';
import { ROUTES } from '../../src/lib/routes.ts';
import * as store from '../../src/lib/store.ts';
import type { BootstrapData } from '../../src/lib/api.ts';
import type { OrgAuditRow, OrgMember, OrgProfile } from '../../src/lib/types.ts';

process.env.NODE_ENV = 'test';
process.env.SEED_DEMO = '1';
process.env.SEED_PASSWORD = 'SvaraDemo123!';

const { app } = await import('../app.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');
const { run } = await import('../db.ts');
const { hashPassword } = await import('../security.ts');
const { insertCredentialAccount } = await import('../account-store.ts');

const ORG_TOKEN = 'orgvis-org-token-0123456789abcdefghijklmn';
const SURVEY_TOKEN = 'orgvis-survey-token-0123456789abcdefghij';
const CONSUMER_ORG = 'modul-15-orgvis';
const CONSUMER_SURVEY = 'modul-15-orgvis-survey';

let server: Server | undefined;
let unlockTestDatabase: (() => Promise<void>) | undefined;
let base = '';

const tokenHash = (value: string) => createHash('sha256').update(value).digest('hex');

async function insertTokenScope(token: string, consumer: string, scope: { organizationId?: string; surveyId?: string }): Promise<void> {
  await run(
    `INSERT INTO integration_token_scopes (token_hash, organization_id, survey_id, created_at, consumer)
     VALUES (?, ?, ?, ?, ?)`,
    tokenHash(token),
    scope.organizationId ?? null,
    scope.surveyId ?? null,
    new Date().toISOString(),
    consumer,
  );
}

async function login(email: string): Promise<string> {
  const response = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Svara-Client': 'web' },
    body: JSON.stringify({ email, password: 'SvaraDemo123!' }),
  });
  assert.equal(response.status, 200, await response.clone().text());
  return (response.headers.get('set-cookie') ?? '').split(';')[0]!;
}

async function orgAudit(cookie: string): Promise<OrgAuditRow[]> {
  const response = await fetch(`${base}/org/audit?limit=500`, { headers: { Cookie: cookie } });
  assert.equal(response.status, 200, await response.clone().text());
  const payload = (await response.json()) as { data: { rows: OrgAuditRow[] } };
  return payload.data.rows;
}

async function integration(
  path: string,
  token: string,
  options: { method?: string; body?: unknown } = {},
): Promise<{ status: number; json: Record<string, unknown> | null; text: string }> {
  const response = await fetch(`${base}${path}`, {
    method: options.method ?? 'GET',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // Endpoint integrasi selalu JSON; biarkan assertion status yang menangkap bila tidak.
  }
  return { status: response.status, json, text };
}

before(async () => {
  unlockTestDatabase = await lockTestDatabase();
  await resetTestDatabase();
  await seedDemoIfEmpty();
  await insertTokenScope(ORG_TOKEN, CONSUMER_ORG, { organizationId: 'org_smk' });
  await insertTokenScope(SURVEY_TOKEN, CONSUMER_SURVEY, { surveyId: 's_demo1' });

  // org_perpus tidak punya org_admin pada seed; kredensial uji ditulis di tabel Better Auth.
  await insertCredentialAccount({
    id: 'u_orgadmin_perpus',
    email: 'orgadmin.perpus@svara.local',
    displayName: 'Admin Perpustakaan',
    role: 'org_admin',
    organizationId: 'org_perpus',
    passwordHash: await hashPassword('SvaraDemo123!'),
  });

  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/api/v1`;
});

after(async () => {
  if (server) {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    server.close((error) => (error ? reject(error) : resolve()));
    await promise;
  }
  await closeTestDatabase();
  await unlockTestDatabase?.();
});

test('pembacaan survey-data dan pembuatan undangan dalam-scope tampil untuk org yang benar sebagai aktor integrasi', async () => {
  const read = await integration('/integration/v1/survey-data?survey_id=s_demo1&version=1', ORG_TOKEN);
  assert.equal(read.status, 200, read.text);
  const invited = await integration('/integration/v1/surveys/s_demo1/invitations', ORG_TOKEN, {
    method: 'POST',
    body: { participant_ref: 'orgvis-peserta-001', label: 'Orgvis · 001' },
  });
  assert.equal(invited.status, 201, invited.text);
  const invitationId = (invited.json?.data as { invitation_id?: string } | undefined)?.invitation_id;
  assert.ok(invitationId);

  const rows = await orgAudit(await login('orgadmin@svara.local'));
  const surveyRead = rows.find((row) => row.actor === CONSUMER_ORG && row.action === 'Ambil data survei' && row.object === 's_demo1 · v1');
  assert.ok(surveyRead, 'pembacaan survey-data dalam-scope harus tampil di audit org');
  assert.equal(surveyRead.integration_actor, true);
  const invitation = rows.find((row) => row.actor === CONSUMER_ORG && row.action === 'Buat undangan layanan' && row.object === `s_demo1 · ${invitationId}`);
  assert.ok(invitation, 'pembuatan undangan layanan dalam-scope harus tampil di audit org');
  assert.equal(invitation.integration_actor, true);

  const serialized = JSON.stringify(rows);
  assert.ok(!serialized.includes(ORG_TOKEN), 'payload audit tidak boleh memuat token mentah');
  assert.ok(!serialized.includes(tokenHash(ORG_TOKEN)), 'payload audit tidak boleh memuat hash token');
});

test('pembacaan status assignment dalam-scope tampil dengan metadata operasional yang tetap terbaca', async () => {
  // Instrumen endpoint status assignment berada di area integrasi pada wave paralel; di sini baris
  // dengan shape SEC-12 disisipkan langsung untuk membuktikan visibilitas read-only di audit org.
  await run(
    `INSERT INTO audit_logs (id, actor, action, object, outcome, at, metadata, account_id, organization_id)
     VALUES ('log_orgvis_assignment_status', ?, 'Baca status assignment layanan', 's_demo1 · assignment a_demo01', 'berhasil', ?, ?, NULL, 'org_smk')`,
    CONSUMER_ORG,
    new Date().toISOString(),
    JSON.stringify({ assignment_id: 'a_demo01', invitation_status: 'used', submitted: true, response_id: 'r_demo01' }),
  );

  const rows = await orgAudit(await login('orgadmin@svara.local'));
  const statusRead = rows.find((row) => row.id === 'log_orgvis_assignment_status');
  assert.ok(statusRead, 'baris status assignment dalam-scope harus tampil di audit org');
  assert.equal(statusRead.integration_actor, true);
  assert.match(statusRead.metadata ?? '', /"assignment_id":"a_demo01"/, 'metadata assignment tetap tersedia untuk detail');
  assert.match(statusRead.metadata ?? '', /"invitation_status":"used"/, 'redaksi tidak menghapus status undangan');
  assert.match(statusRead.metadata ?? '', /"submitted":true/, 'redaksi tidak menghapus status kiriman');
});

test('penghapusan token tercabut tidak menghilangkan label integrasi pada audit lama', async () => {
  const admin = await login('admin@svara.local');
  const revoked = await fetch(`${base}/admin/integration/tokens`, {
    method: 'POST',
    headers: { Cookie: admin, 'Content-Type': 'application/json', 'X-Svara-Client': 'web' },
    body: JSON.stringify({ consumer: CONSUMER_ORG, organization_id: 'org_smk', expires_at: null }),
  });
  assert.equal(revoked.status, 201, await revoked.clone().text());
  const created = ((await revoked.json()) as { data: { credential: { id: string }; token: string } }).data;
  const used = await integration('/integration/v1/survey-data?survey_id=s_demo1&version=1', created.token);
  assert.equal(used.status, 200, used.text);

  const removed = await fetch(`${base}/admin/integration/tokens/${encodeURIComponent(created.credential.id)}`, {
    method: 'DELETE',
    headers: { Cookie: admin, 'X-Svara-Client': 'web' },
  });
  assert.equal(removed.status, 409, 'token aktif harus dicabut dulu');

  const revoke = await fetch(`${base}/admin/integration/tokens/${encodeURIComponent(created.credential.id)}/revoke`, {
    method: 'POST',
    headers: { Cookie: admin, 'X-Svara-Client': 'web' },
  });
  assert.equal(revoke.status, 200, await revoke.clone().text());
  const deleted = await fetch(`${base}/admin/integration/tokens/${encodeURIComponent(created.credential.id)}`, {
    method: 'DELETE',
    headers: { Cookie: admin, 'X-Svara-Client': 'web' },
  });
  assert.equal(deleted.status, 200, await deleted.clone().text());

  const rows = await orgAudit(await login('orgadmin@svara.local'));
  const history = rows.find((row) => row.actor === CONSUMER_ORG && row.action === 'Ambil data survei' && row.object === 's_demo1 · v1' && row.integration_actor);
  assert.ok(history, 'audit lama dari consumer tetap terlabeli setelah baris token dihapus');
});

test('penolakan integrasi yang terpetakan ke org tampil tanpa bocor lintas org; penolakan tak dikenal tetap tersembunyi', async () => {
  const orgCross = await integration('/integration/v1/survey-data?survey_id=s_demo3', ORG_TOKEN);
  assert.equal(orgCross.status, 404, orgCross.text);
  const surveyCross = await integration('/integration/v1/survey-data?survey_id=s_demo3', SURVEY_TOKEN);
  assert.equal(surveyCross.status, 404, surveyCross.text);

  await run(
    `INSERT INTO audit_logs (id, actor, action, object, outcome, at, metadata, account_id, organization_id)
     VALUES
       ('log_orgvis_unknown_denial', 'integrasi-tak-dikenal', 'Kredensial integrasi tidak dikenal', 'endpoint integrasi · kredensial tidak dikenal', 'ditolak', ?, NULL, NULL, NULL),
       ('log_orgvis_public_not_integration', 'publik', 'Baca jawaban individual', 's_demo1', 'berhasil', ?, NULL, NULL, NULL),
       ('log_orgvis_legacy_user_not_integration', 'u_creator_a', 'Baca jawaban individual', 's_demo1', 'berhasil', ?, NULL, NULL, NULL)`,
    new Date().toISOString(),
    new Date().toISOString(),
    new Date().toISOString(),
  );

  const smkRows = await orgAudit(await login('orgadmin@svara.local'));
  const perpusRows = await orgAudit(await login('orgadmin.perpus@svara.local'));

  const orgTokenDenial = perpusRows.find((row) => row.actor === CONSUMER_ORG && row.action === 'Akses integrasi di luar cakupan' && row.object === 's_demo3');
  assert.ok(orgTokenDenial, 'penolakan yang menyentuh survei org target harus terlihat oleh org target');
  assert.equal(orgTokenDenial.integration_actor, true);

  const surveyTokenDenial = perpusRows.find((row) => row.actor === CONSUMER_SURVEY && row.action === 'Akses integrasi di luar cakupan' && row.object === 's_demo3');
  assert.ok(surveyTokenDenial, 'organization_id NULL masih terlihat bila survei target dapat menyimpulkan orgnya');
  assert.equal(surveyTokenDenial.integration_actor, true);

  assert.ok(
    !smkRows.some((row) => row.actor === CONSUMER_SURVEY && row.object === 's_demo3'),
    'penolakan terhadap survei org lain tidak boleh bocor ke org SMK',
  );
  for (const hiddenId of ['log_orgvis_unknown_denial', 'log_orgvis_public_not_integration', 'log_orgvis_legacy_user_not_integration']) {
    assert.ok(!smkRows.some((row) => row.id === hiddenId), `${hiddenId} tidak boleh tampil di org SMK`);
    assert.ok(!perpusRows.some((row) => row.id === hiddenId), `${hiddenId} tidak boleh tampil di org Perpus`);
  }
});

test('metadata integrasi tidak diredaksi berlebihan, kode undangan tetap tersamar, dan ekspor memakai lingkup yang sama', async () => {
  const metadata = JSON.stringify({
    rows: 7,
    version_id: 'v_demo1_1',
    reason: 'uji-visibilitas',
    invitation_code: 'UND-RAHASIA123',
  });
  await run(
    `INSERT INTO audit_logs (id, actor, action, object, outcome, at, metadata, account_id, organization_id)
     VALUES ('log_orgvis_metadata', ?, 'Ambil data survei', 's_demo1 · v1', 'berhasil', ?, ?, NULL, 'org_smk')`,
    CONSUMER_ORG,
    new Date().toISOString(),
    metadata,
  );

  const cookie = await login('orgadmin@svara.local');
  const rows = await orgAudit(cookie);
  const row = rows.find((audit) => audit.id === 'log_orgvis_metadata');
  assert.ok(row);
  assert.match(row.metadata ?? '', /"rows":7/, 'jumlah baris tetap tersedia');
  assert.match(row.metadata ?? '', /"version_id":"v_demo1_1"/, 'versi tetap tersedia');
  assert.match(row.metadata ?? '', /"reason":"uji-visibilitas"/, 'alasan operasional tetap tersedia');
  assert.match(row.metadata ?? '', /UND-\*\*\*/, 'kode undangan pada metadata tetap tersamar');
  assert.ok(!(row.metadata ?? '').includes('UND-RAHASIA123'), 'kode undangan utuh tidak boleh keluar');

  const exported = await fetch(`${base}/org/audit/export`, { headers: { Cookie: cookie } });
  assert.equal(exported.status, 200, await exported.clone().text());
  const csv = await exported.text();
  assert.ok(csv.includes('Ambil data survei'), 'ekspor memakai lingkup audit integrasi yang sama');
  assert.ok(csv.includes(CONSUMER_ORG), 'consumer integrasi tetap teridentifikasi pada ekspor');
});

const router = {
  back: () => {}, forward: () => {}, refresh: () => {}, hmrRefresh: () => {}, push: () => {}, replace: () => {},
  prefetch: () => {}, bfcacheId: 'test',
};

function renderNode(pathname: string, node: ReactNode): string {
  return renderToStaticMarkup(
    createElement(AppRouterContext.Provider, { value: router },
      createElement(PathnameContext.Provider, { value: pathname },
        createElement(SearchParamsContext.Provider, { value: new URLSearchParams() },
          createElement(ToastProvider, null, node)))),
  );
}

async function orgAdminUiSession(): Promise<void> {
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

function tableRow(html: string, text: string): string {
  const match = [...html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/g)].find(([markup]) => markup.includes(text));
  assert.ok(match, `Baris dengan ${text} harus dirender`);
  return match[0];
}

test('UI org admin memberi label Integrasi pada consumer dan tetap menampilkan anggota sebagai nama akun', async (t) => {
  await orgAdminUiSession();
  const profile: OrgProfile = {
    id: 'org_contoh', organization_name: 'SMK Contoh', organization_type: 'school',
    policy_url: 'https://contoh.test/privasi', terms_url: 'https://contoh.test/ketentuan', retention_days: 365,
    data_request_contact: 'dpo@contoh.test', cross_border_transfer: null, notice_version: '1.0',
  };
  const members: OrgMember[] = [
    { id: 'u_creator', email: 'creator@contoh.test', display_name: 'Creator Aktif', role: 'creator', status: 'active', created_at: '2026-11-01T01:00:00Z' },
    { id: 'u_orgadmin', email: 'orgadmin@contoh.test', display_name: 'Admin Organisasi', role: 'org_admin', status: 'active', created_at: '2026-11-01T01:00:00Z' },
  ];
  const auditRows: OrgAuditRow[] = [
    {
      id: 'oa_integration', at: '2026-11-12T03:00:00Z', actor: 'modul-15-ui', action: 'Baca status assignment layanan',
      object: 's_org · assignment a_1', outcome: 'berhasil', metadata: null, integration_actor: true,
    },
    {
      id: 'oa_member', at: '2026-11-12T02:00:00Z', actor: 'u_creator', action: 'Ubah profil',
      object: 'org_contoh', outcome: 'berhasil', metadata: null, integration_actor: false,
    },
  ];
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('/org/profile')) return Response.json({ data: { source: 'organization', profile, notices: [] } });
    if (url.includes('/org/members')) return Response.json({ data: { members } });
    if (url.includes('/org/invitations')) return Response.json({ data: { invitations: [], ttl_days: 21 } });
    if (url.includes('/org/audit')) return Response.json({ data: { rows: auditRows } });
    throw new Error(`Permintaan tak terduga: ${url}`);
  });
  await store.loadOrgWorkspace();

  const html = renderNode(ROUTES.adminOrg, createElement(AdminOrgPage));
  const integrationRow = tableRow(html, 'Baca status assignment layanan');
  assert.match(integrationRow, /Integrasi ·/u, 'consumer ditampilkan sebagai layanan eksternal');
  assert.match(integrationRow, /modul-15-ui/u, 'nama consumer tetap terbaca');
  const memberRow = tableRow(html, 'Ubah profil');
  assert.match(memberRow, /Creator Aktif/u, 'akun anggota tetap memakai nama anggota');
  assert.doesNotMatch(memberRow, /Integrasi ·/u, 'akun anggota tidak dilabeli integrasi');

  const detail = renderToStaticMarkup(createElement(AuditDetailContent, {
    log: auditRows[0]!,
    names: new Map(members.map((member) => [member.id, member.display_name])),
  }));
  assert.match(detail, /Integrasi ·/u, 'drawer detail juga melabeli consumer integrasi');
  assert.match(detail, /modul-15-ui/u);
  store.cancelOrgWorkspaceLoad();
});
