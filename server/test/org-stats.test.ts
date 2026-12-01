import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { closeTestDatabase, lockTestDatabase, resetTestDatabase } from './test-db.ts';
import { recordQueries } from './query-log.ts';

// Impor dinamis: test-db.ts wajib menetapkan DATABASE_URL sebelum app/db dimuat (batas pemuatan modul tes).
const { app } = await import('../app.ts');
const { run } = await import('../db.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');
const { hashPassword } = await import('../security.ts');

/*
 * Seed: s_demo1, s_demo2, s_demo4 milik org_smk; s_demo3 draf tanpa versi milik org_perpus.
 * Respons seed dihapus lalu diganti relatif terhadap jam WIB saat tes berjalan agar bucket
 * deret deterministik tanpa jam dinding.
 */
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Waktu dinding WIB `HH:mm` pada `daysAgo` hari lalu, sebagai `Date` UTC nyata. */
function wibDaysAgo(daysAgo: number, hour: number, minute: number): Date {
  const wib = new Date(Date.now() + WIB_OFFSET_MS);
  return new Date(Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate() - daysAgo, hour, minute) - WIB_OFFSET_MS);
}

/** Kunci bucket WIB dari `Date` untuk rentang tertentu — acuan independen dari SQL. */
function pointFor(range: string, date: Date): string {
  const wib = new Date(date.getTime() + WIB_OFFSET_MS).toISOString();
  if (range === 'today') return `${wib.slice(0, 10)}T${wib.slice(11, 13)}`;
  if (range === '6m') return wib.slice(0, 7);
  return wib.slice(0, 10);
}

/** Deret bucket penuh rentang dari jam WIB saat tes berjalan, sama dengan kontrak `/admin/stats`. */
function bucketKeys(range: string): string[] {
  const wib = new Date(Date.now() + WIB_OFFSET_MS);
  if (range === 'today') {
    const day = wib.toISOString().slice(0, 10);
    return Array.from({ length: 24 }, (_, hour) => `${day}T${String(hour).padStart(2, '0')}`);
  }
  if (range === '6m') {
    return Array.from({ length: 6 }, (_, index) =>
      new Date(Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth() - (5 - index), 1)).toISOString().slice(0, 7),
    );
  }
  const days = range === '7d' ? 7 : 30;
  return Array.from({ length: days }, (_, index) =>
    new Date(Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate() - (days - 1 - index))).toISOString().slice(0, 10),
  );
}

function expectedChart(range: string, dates: Date[]): Array<{ point: string; responses: number }> {
  const counts = new Map(bucketKeys(range).map((point) => [point, 0]));
  for (const date of dates) {
    const point = pointFor(range, date);
    if (counts.has(point)) counts.set(point, (counts.get(point) ?? 0) + 1);
  }
  return [...counts].map(([point, responses]) => ({ point, responses }));
}

/** Respons org_smk terkendali: 0, 1, 6, dan 29 hari lalu. */
const OWN_RESPONSES = [wibDaysAgo(0, 9, 0), wibDaysAgo(1, 9, 0), wibDaysAgo(6, 9, 0), wibDaysAgo(29, 9, 0)];
/** Respons organisasi lain (org_perpus) yang TIDAK boleh ikut terhitung. */
const FOREIGN_RESPONSES = [wibDaysAgo(0, 9, 5), wibDaysAgo(1, 9, 5)];

interface OrgStatsPayload {
  surveys: number;
  published: number;
  drafts: number;
  responses: number;
  members: number;
  evidencePending: number;
  chart: Array<{ point: string; responses: number }>;
  perSurvey: Array<{ id: string; title: string; status: string; responses: number }>;
}

let server: Server | undefined;
let base = '';
let unlockTestDatabase: (() => Promise<void>) | undefined;

async function login(email: string, password = 'SvaraDemo123!'): Promise<string> {
  const response = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Svara-Client': 'web' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(response.status, 200, await response.clone().text());
  return (response.headers.get('set-cookie') ?? '').split(';')[0]!;
}

async function stats(cookie: string, range?: string): Promise<Response> {
  return fetch(`${base}/org/stats${range === undefined ? '' : `?range=${range}`}`, {
    headers: { Cookie: cookie, 'X-Svara-Client': 'web' },
  });
}

async function statsData(cookie: string, range?: string): Promise<OrgStatsPayload> {
  const response = await stats(cookie, range);
  assert.equal(response.status, 200, await response.clone().text());
  return ((await response.json()) as { data: OrgStatsPayload }).data;
}

/** Sisipkan respons untuk survei/versi tertentu tanpa menyentuh jawaban. */
async function insertResponse(id: string, surveyId: string, versionId: string, submitted: Date): Promise<void> {
  await run(
    "INSERT INTO respondents (id, source, external_ref, created_at) VALUES (?, 'public_link', NULL, ?)",
    `p_${id}`,
    submitted.toISOString(),
  );
  await run(
    `INSERT INTO responses (id, survey_id, version_id, assignment_id, respondent_id, collection_mode, identity_source, submitted_at, idempotency_key)
     VALUES (?, ?, ?, NULL, ?, 'standalone', 'local', ?, ?)`,
    id,
    surveyId,
    versionId,
    `p_${id}`,
    submitted.toISOString(),
    `key-${id}`,
  );
}

before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.SEED_DEMO = '1';
  unlockTestDatabase = await lockTestDatabase();
  await resetTestDatabase();
  await seedDemoIfEmpty();
  // Kosongkan respons seed: hitungan dan deret hanya berasal dari baris terkendali di atas.
  await run('DELETE FROM responses');
  for (const [index, submitted] of OWN_RESPONSES.entries()) {
    await insertResponse(`r_own_${index}`, 's_demo1', 'v_demo1_1', submitted);
  }
  // Draf org_perpus belum punya versi; tambahkan satu supaya respons lintas organisasi sah secara FK.
  await run(
    `INSERT INTO survey_versions (id, survey_id, number, status, notice_version, published_at, closed_at)
     VALUES ('v_demo3_1', 's_demo3', 1, 'draft', '1.0', NULL, NULL)`,
  );
  for (const [index, submitted] of FOREIGN_RESPONSES.entries()) {
    await insertResponse(`r_foreign_${index}`, 's_demo3', 'v_demo3_1', submitted);
  }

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

test('statistik organisasi: hitungan lingkup sendiri dengan bentuk respons yang lengkap', async () => {
  const cookie = await login('orgadmin@svara.local');
  const response = await stats(cookie, '30d');
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(response.headers.get('cache-control'), 'no-store', 'ringkasan tidak boleh di-cache');
  const { data } = (await response.json()) as { data: OrgStatsPayload };

  // org_smk: s_demo1 (published), s_demo2 (published), s_demo4 (archived). s_demo3 milik org_perpus.
  assert.deepEqual(
    data.perSurvey.map((row) => row.id).sort(),
    ['s_demo1', 's_demo2', 's_demo4'],
    'hanya survei organisasi sendiri yang dirinci',
  );
  assert.deepEqual(
    data.perSurvey.map((row) => [row.id, row.status, row.responses]),
    [
      ['s_demo1', 'published', 4],
      ['s_demo2', 'published', 0],
      ['s_demo4', 'archived', 0],
    ],
    'respons per survei terhitung tepat',
  );
  assert.equal(data.surveys, 3);
  assert.equal(data.published, 2);
  assert.equal(data.drafts, 0);
  assert.equal(data.responses, 4, 'hanya respons survei organisasi sendiri');
  // Anggota aktif org_smk di seed: creator.a, officer, orgadmin (org_perpus punya 1).
  assert.equal(data.members, 3);
  // c_demo01 self_attested (org_smk); c_demo02 belum self_attested, bukan anggota org_smk.
  assert.equal(data.evidencePending, 1);
  assert.deepEqual(data.chart, expectedChart('30d', OWN_RESPONSES), 'deret hanya menghitung respons organisasi sendiri');
});

test('statistik organisasi: data organisasi lain tidak ikut terhitung', async () => {
  const cookie = await login('orgadmin@svara.local');
  const before = await statsData(cookie, '30d');

  // Tambah data org_perpus: dua respons baru, anggota baru, dan bukti wali self_attested.
  await insertResponse('r_foreign_extra', 's_demo3', 'v_demo3_1', wibDaysAgo(0, 10, 0));
  await run(
    `INSERT INTO accounts (id, email, display_name, role, status, password_hash, created_at, organization_id)
     VALUES ('u_perpus_extra', 'perpus.extra@svara.local', 'Anggota Perpus', 'creator', 'active', ?, '2026-11-20T01:00:00Z', 'org_perpus')`,
    await hashPassword('SvaraDemo123!'),
  );
  await run(
    `INSERT INTO consent_records (id, survey_id, version_id, notice_version, basis, status, recorded_at, respondent_click, guardian_evidence_status, guardian_evidence_ref)
     VALUES ('c_perpus_extra', 's_demo3', 'v_demo3_1', '1.0', 'Persetujuan diri', 'granted', '2026-11-20T01:00:00Z', 1, 'self_attested', NULL)`,
  );

  const after = await statsData(cookie, '30d');
  assert.deepEqual(after, before, 'data organisasi lain tidak boleh mengubah satu angka pun');
});

test('statistik organisasi: rentang mengubah jumlah bucket sesuai pola platform', async () => {
  const cookie = await login('orgadmin@svara.local');

  const week = await statsData(cookie, '7d');
  assert.equal(week.chart.length, 7);
  assert.deepEqual(week.chart, expectedChart('7d', OWN_RESPONSES));
  assert.equal(
    week.chart.reduce((sum, row) => sum + row.responses, 0),
    3,
    'tiga respons org_smk berada dalam 7 hari WIB terakhir',
  );

  const today = await statsData(cookie, 'today');
  assert.equal(today.chart.length, 24);
  assert.deepEqual(today.chart, expectedChart('today', OWN_RESPONSES));

  const months = await statsData(cookie, '6m');
  assert.equal(months.chart.length, 6);
  assert.deepEqual(months.chart, expectedChart('6m', OWN_RESPONSES));

  const missing = await statsData(cookie);
  assert.equal(missing.chart.length, 30, 'tanpa range memakai default 30 hari');
  assert.deepEqual(await statsData(cookie, '30d'), missing);
});

test('statistik organisasi: satu query agregat per rentang', async () => {
  const cookie = await login('orgadmin@svara.local');
  for (const range of ['today', '7d', '30d', '6m']) {
    const { result, queries } = await recordQueries(() => stats(cookie, range));
    assert.equal(result.status, 200);
    const chartQueries = queries.filter((query) => /generate_series/i.test(query.sql) && /\bFROM responses\b/i.test(query.sql));
    assert.equal(chartQueries.length, 1, `rentang ${range} harus memakai satu query deret`);
    assert.match(chartQueries[0]!.sql, /survey_id IN \(SELECT id FROM surveys WHERE organization_id = \$\d+\)/u, 'filter organisasi ikut di query deret');
  }
});

test('statistik organisasi: peran di luar org_admin ditolak', async () => {
  const creator = await stats(await login('creator.a@svara.local'));
  assert.equal(creator.status, 403);
  const superAdmin = await stats(await login('admin@svara.local'));
  assert.equal(superAdmin.status, 403, 'super admin tidak membaca statistik organisasi');
  const anonymous = await fetch(`${base}/org/stats`, { headers: { 'X-Svara-Client': 'web' } });
  assert.equal(anonymous.status, 401);
  // org_admin tanpa organisasi tetap ditolak: lingkup tidak bisa ditentukan.
  await run(
    `INSERT INTO accounts (id, email, display_name, role, status, password_hash, created_at, organization_id)
     VALUES ('u_orgadmin_bebas', 'orgadmin.bebas@svara.local', 'Admin Bebas', 'org_admin', 'active', ?, '2026-11-20T01:00:00Z', NULL)`,
    await hashPassword('SvaraDemo123!'),
  );
  const orgless = await stats(await login('orgadmin.bebas@svara.local'));
  assert.equal(orgless.status, 403);
});

test('statistik organisasi: range tak dikenal ditolak 400', async () => {
  const cookie = await login('orgadmin@svara.local');
  const response = await stats(cookie, 'tahun-ini');
  assert.equal(response.status, 400);
  const body = (await response.json()) as { code?: string; error?: string };
  assert.equal(body.code, 'validation_error');
  assert.match(body.error ?? '', /range/);
});
