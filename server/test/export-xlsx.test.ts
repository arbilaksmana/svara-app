import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { ServerResponse, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, mock, test } from 'node:test';
import { XMLParser } from 'fast-xml-parser';
import { strFromU8, unzipSync } from 'fflate';
import { closeTestDatabase, resetTestDatabase } from './test-db.ts';

process.env.EXPORT_BATCH_SIZE = '2';
process.env.SEED_DEMO = '1';
const { app } = await import('../app.ts');
const { all, get, pool, run, withTx } = await import('../db.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');

const context = { 'X-Export-Recipient': 'Tim QA', 'X-Export-Purpose': 'Uji format technostress' };
const sampleText = '=SUM(A1:A9) & <tag>\r\nbaris \u{1f642}';
const stamp = '2026-12-15T00:00:00.000Z';
let server: Server;
let base: string;
let owner: string;
let officer: string;
let survey: string;

async function call(path: string, cookie = owner, headers: Record<string, string> = {}, body?: object) {
  return fetch(`${base}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-Svara-Client': 'web', Cookie: cookie, ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function login(email: string) {
  const result = await call('/auth/login', '', {}, { email, password: 'SvaraDemo123!' });
  assert.equal(result.status, 200, await result.clone().text());
  return result.headers.get('set-cookie')!.split(';')[0]!;
}

function download(version?: string, cookie = owner, headers = context) {
  return call(`/surveys/${survey}/export?format=xlsx${version ? `&version=${version}` : ''}`, cookie, headers);
}

function downloadGeneral(id: string, version = 'all', cookie = owner, headers = context) {
  return call(`/surveys/${id}/export?format=xlsx_general&version=${version}`, cookie, headers);
}

async function generalWorkbook(response: Response) {
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.match(response.headers.get('content-disposition') ?? '', /-umum\.xlsx"$/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('x-svara-export-email'), null);
  const zip = unzipSync(new Uint8Array(await response.arrayBuffer()));
  const xml = (path: string) => {
    assert.ok(zip[path], `Missing XLSX part: ${path}`);
    return strFromU8(zip[path]);
  };
  const sheets = [...xml('xl/workbook.xml').matchAll(/<sheet name="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(sheets, ['Data_Survei', 'Panduan_Pengisian', 'Metadata_Respons']);
  const parser = new XMLParser({
    ignoreAttributes: false,
    parseTagValue: false,
    trimValues: false,
    isArray: (_name, path) => path === 'worksheet.sheetData.row' || path === 'worksheet.sheetData.row.c',
  });
  function parseSheet(index: number) {
    const source = xml(`xl/worksheets/sheet${index}.xml`);
    assert.doesNotMatch(source, /<f[\s/>]/);
    const sheet: { worksheet: { sheetData: { row: { c: { '@_t': string; v?: string; is?: { t: string | { '#text': string } } }[] }[] } } } = parser.parse(source);
    const [header, ...rows] = sheet.worksheet.sheetData.row.map(({ c }) => c.map((cell) => {
      if (cell['@_t'] === 'n') return Number(cell.v);
      assert.equal(cell['@_t'], 'inlineStr');
      const text = cell.is?.t;
      return (typeof text === 'object' ? text['#text'] : text) ?? null;
    }));
    assert.ok(header);
    return { header, rows };
  }
  const data = parseSheet(1);
  const guide = parseSheet(2);
  const metadata = parseSheet(3);
  assert.match(xml('[Content_Types].xml'), /PartName="\/xl\/worksheets\/sheet3\.xml"/);
  assert.match(xml('xl/_rels/workbook.xml.rels'), /Target="worksheets\/sheet3\.xml" Id="rId3"/);
  assert.match(xml('xl/worksheets/sheet1.xml'), /<c r="A1" s="1"/);
  assert.match(xml('xl/styles.xml'), /1E3A8A/);
  return { data, guide, metadata };
}

async function rejectDownload(response: Response, status: number, code: string) {
  assert.equal(response.status, status, response.headers.get('content-disposition') ?? await response.clone().text());
  assert.equal(response.headers.get('content-disposition'), null);
  const result = await response.json();
  assert.equal(result.code, code);
  return result;
}

async function instrument(number: number, options: {
  label?: string;
  scale?: number[];
  duplicate?: boolean;
  type?: 'single_choice';
  choices?: 'mixed' | 'only';
} = {}, surveyId = survey) {
  const version = `v_xlsx_${number}`;
  await run(
    "INSERT INTO survey_versions (id, survey_id, number, status, notice_version, published_at) VALUES (?, ?, ?, 'closed', '1.0', ?)",
    version, surveyId, number, stamp,
  );
  const questions = [
    ...(options.choices !== 'only' ? [
      { code: 'L', type: options.type ?? 'likert', label: options.label ?? 'Seberapa nyaman?' },
      { code: 'E', type: 'short_text', label: 'Ceritakan kendala' },
    ] : []),
    ...(options.choices ? [{ code: 'C', type: 'single_choice', label: 'Pilihan rahasia' }] : []),
    ...(options.duplicate ? [{ code: 'E2', type: 'short_text', label: 'Ceritakan kendala' }] : []),
  ];
  if (number === 1) questions.reverse();
  for (const [{ code, type, label }, ord] of questions.map((question, index) => [question, index + 1] as const)) {
    const questionId = `${version}_${code}`;
    await run(
      'INSERT INTO questions (id, version_id, code, ord, type, required, section, section_key, label) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)',
      questionId, version, code, ord, type, 'Bagian 1', 'sec_qaxlsx', label,
    );
    const values = code === 'L' ? options.scale ?? [1, 2, 3, 4, 5] : code === 'C' ? [-2, 10] : [];
    for (const [index, value] of values.entries()) {
      await run('INSERT INTO question_options (id, question_id, ord, label, value) VALUES (?, ?, ?, ?, ?)',
        `${questionId}_opt${index}`, questionId, index + 1, `Nilai ${value}`, value);
    }
  }
  return version;
}

async function addResponse(number: number, version: number, name: string, value: number, text: string | null, surveyId = survey) {
  const id = `r_xlsx${number}`;
  const respondentId = `p_xlsx${number}`;
  await run(
    "INSERT INTO respondents (id, source, email, name, gender, age, created_at) VALUES (?, 'public_link', ?, ?, 'perempuan', 22, ?)",
    respondentId, `private${number}@example.test`, name, stamp,
  );
  await run(
    "INSERT INTO responses (id, survey_id, version_id, respondent_id, collection_mode, identity_source, submitted_at, idempotency_key) VALUES (?, ?, ?, ?, 'standalone', 'local', ?, ?)",
    id, surveyId, `v_xlsx_${version}`, respondentId, stamp, `key-${id}`,
  );
  for (const [code, numeric, essay, skipped] of [['L', value, null, 0], ['E', null, text, text === null ? 1 : 0]] as const) {
    await run('INSERT INTO answers (id, response_id, question_id, question_code, value, text, skipped) VALUES (?, ?, ?, ?, ?, ?, ?)',
      `${id}_${code}`, id, `v_xlsx_${version}_${code}`, code, numeric, essay, skipped);
  }
}

before(async () => {
  await resetTestDatabase();
  await seedDemoIfEmpty();
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/api/v1`;
  owner = await login('creator.a@svara.local');
  officer = await login('officer@svara.local');
  const response = await call('/surveys', owner, {}, { title: 'QA Excel technostress' });
  assert.equal(response.status, 201, await response.clone().text());
  survey = (await response.json()).data.survey.id;
  // The API creates a draft v1. Move it aside; the test instruments are immutable published history.
  await run('UPDATE survey_versions SET number = 10 WHERE survey_id = ?', survey);
  await instrument(1);
  await instrument(2);
  await run("UPDATE surveys SET status = 'closed', current_version_id = 'v_xlsx_2' WHERE id = ?", survey);
  await run("UPDATE survey_versions SET identity_gender_enabled = true, identity_age_enabled = true WHERE id = 'v_xlsx_2'");
  await addResponse(1, 1, '=1+1', 5, sampleText);
  await addResponse(2, 2, 'Siswa Uji Dua', 1, null);
  await addResponse(3, 1, 'Siswa Uji Tiga', 3, '+62 812');
});

after(async () => {
  if (server) {
    const closed = once(server, 'close');
    server.close();
    await closed;
  }
  await closeTestDatabase();
});

test('XLSX gabungan memuat versi historis, sel bertipe benar, dan hanya kolom template', async () => {
  const response = await download();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.equal(response.headers.get('content-disposition'), `attachment; filename="hasil-${survey}-semua-versi.xlsx"`);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('x-svara-export-email'), null);
  const zip = unzipSync(new Uint8Array(await response.arrayBuffer()));
  const xml = (path: string) => strFromU8(zip[`xl/${path}.xml`]!);
  const data = xml('worksheets/sheet1');
  const guide = xml('worksheets/sheet2');
  assert.deepEqual([...xml('workbook').matchAll(/<sheet name="([^"]+)"/g)].map((match) => match[1]), ['Data_Survei', 'Panduan_Pengisian']);
  assert.deepEqual([...data.matchAll(/<c r="[A-Z]+1"[^>]*><is><t>([^<]*)</g)].map((match) => match[1]),
    ['name', '[Q][Likert] Seberapa nyaman?', '[Q][Essay] Ceritakan kendala', 'kalkulasi', 'kategori']);
  assert.match(data, /<dimension ref="A1:E4"/);
  assert.equal([...data.matchAll(/<row /g)].length, 4);
  assert.match(data, /<c r="A2" t="inlineStr"><is><t>=1\+1<\/t>/);
  assert.match(data, /<c r="B2" t="n"><v>5<\/v>/);
  assert.match(data, /<c r="C2" t="inlineStr"><is><t>=SUM\(A1:A9\) &amp; &lt;tag&gt;&#13;\nbaris \u{1f642}<\/t>/u);
  assert.match(data, /<c r="B3" t="n"><v>1<\/v>/);
  assert.match(data, /<c r="C3" t="inlineStr" \/>/);
  assert.match(data, /<c r="B4" t="n"><v>3<\/v>/);
  assert.equal([...data.matchAll(/<c r="[DE][234]" t="inlineStr" \/>/g)].length, 6);
  assert.doesNotMatch(data + guide, /<f[\s>]|(?:private\d|respondent_(?:email|id|gender|age)|Pilihan rahasia|Aditya Pratama|Budi Santoso|r_xlsx)/);
  assert.match(guide, /<dimension ref="A1:C5"/);
  assert.match(guide, /Jika sudah ada hasil kalkulasi &amp; kategori/);
  assert.match(xml('styles'), /1E3A8A/);

  const audits = await all<{ action: string; outcome: string; metadata: string }>(
    'SELECT action, outcome, metadata FROM audit_logs WHERE object = ? ORDER BY at, action DESC', `${survey} · semua versi`,
  );
  assert.deepEqual(audits.map(({ action, outcome }) => [action, outcome]), [['Mulai ekspor XLSX', 'dimulai'], ['Ekspor XLSX', 'berhasil']]);
  const success = JSON.parse(audits[1]!.metadata);
  assert.deepEqual({ rows: success.rows, recipient: success.recipient, purpose: success.purpose },
    { rows: 3, recipient: context['X-Export-Recipient'], purpose: context['X-Export-Purpose'] });
  assert.doesNotMatch(JSON.stringify(audits), /private1|SUM|Siswa Uji/);
  assert.equal((await get<{ total: number }>('SELECT COUNT(*) AS total FROM export_artifacts WHERE survey_id = ?', survey))!.total, 0);
});

test('XLSX menolak ekspor, izin individual, dan izin esai yang tidak diberikan', async () => {
  await rejectDownload(await download(undefined, officer), 403, 'forbidden_export');
  await run('UPDATE survey_settings SET allow_individual = 1 WHERE survey_id = ?', survey);
  await run(
    "INSERT INTO access_grants (id, account_id, survey_id, can_read_individual, can_export, can_read_free_text) VALUES ('grant_xlsx', 'u_petugas', ?, 0, 1, 0)",
    survey,
  );
  await rejectDownload(await download(undefined, officer), 403, 'forbidden_export_individual');
  await run("UPDATE access_grants SET can_read_individual = 1 WHERE id = 'grant_xlsx'");
  await rejectDownload(await download(undefined, officer), 403, 'forbidden_export_free_text');
  const csv = await call(`/surveys/${survey}/export`, officer, context);
  assert.equal(csv.status, 200);
  const body = await csv.text();
  assert.match(body, /response_id,respondent_id,respondent_email,respondent_name/);
  assert.match(body, /r_xlsx1/);
  assert.doesNotMatch(body, /SUM|Ceritakan kendala/);
});

test('XLSX menolak konteks yang hilang atau melebihi batas', async () => {
  await rejectDownload(await download(undefined, owner, { ...context, 'X-Export-Recipient': '' }), 422, 'export_context_required');
  await rejectDownload(await download(undefined, owner, { ...context, 'X-Export-Purpose': '' }), 422, 'export_context_required');
  await rejectDownload(await download(undefined, owner, { ...context, 'X-Export-Purpose': 'x'.repeat(201) }), 422, 'validation_error');
});

test('XLSX menolak perubahan arti, tipe, skala dan header rancu; versi lama tetap bisa dipilih', async () => {
  const changed = await instrument(3, { label: 'Seberapa sering?' });
  const changedMeaning = await rejectDownload(await download(), 409, 'xlsx_incompatible_instrument');
  assert.ok(changedMeaning.details.issues.some((issue: { type: string }) => issue.type === 'question_meaning_changed'));
  assert.match(changedMeaning.error, /Pilih satu versi.*Excel umum.*CSV/);
  await run("UPDATE question_options SET label = 'Arti baru untuk 5' WHERE question_id = 'v_xlsx_3_L' AND value = 5");
  const changedAnchor = await rejectDownload(await download(), 409, 'xlsx_incompatible_instrument');
  assert.ok(changedAnchor.details.issues.some((issue: { type: string }) => issue.type === 'likert_scale_changed'));
  const changedType = await instrument(4, { type: 'single_choice' });
  const changedScale = await instrument(5, { scale: [0, 1, 2, 3, 4, 5] });
  const ambiguous = await instrument(6, { duplicate: true });
  const allVersions = await rejectDownload(await download(), 409, 'xlsx_incompatible_instrument');
  assert.ok(allVersions.details.issues.some((issue: { type: string }) => issue.type === 'question_type_changed'));
  const scoped = await download(changed);
  assert.equal(scoped.status, 200, await scoped.clone().text());
  await scoped.arrayBuffer();
  const unsupportedType = await rejectDownload(await download(changedType), 409, 'xlsx_incompatible_instrument');
  assert.ok(unsupportedType.details.issues.some((issue: { type: string }) => issue.type === 'unsupported_question_type'));
  const scale = await rejectDownload(await download(changedScale), 409, 'xlsx_incompatible_instrument');
  assert.match(scale.error, /skala 1 sampai 5/);
  const headers = await rejectDownload(await download(ambiguous), 409, 'xlsx_incompatible_instrument');
  assert.match(headers.error, /tidak bisa dibedakan/);
  const old = await download('v_xlsx_1');
  assert.equal(old.status, 200);
  const xml = strFromU8(unzipSync(new Uint8Array(await old.arrayBuffer()))['xl/worksheets/sheet1.xml']!);
  assert.match(xml, /<dimension ref="A1:E3"/);
  assert.doesNotMatch(xml, /Siswa Uji Dua/);
  for (const version of ['v_demo1_1', 'v_inexistent']) {
    await rejectDownload(await download(version), 404, 'version_not_found');
  }
});

test('XLSX melaporkan respons lama tanpa nama dan menolak nilai Likert yang tidak kompatibel', async () => {
  await run("UPDATE respondents SET name = NULL WHERE id = 'p_xlsx2'");
  await run("UPDATE answers SET value = 2.5 WHERE id = 'r_xlsx2_L'");
  try {
    const error = await rejectDownload(await download('v_xlsx_2'), 409, 'xlsx_incompatible_responses');
    assert.deepEqual(error.details.issues, [
      { type: 'unnamed_response', count: 1 },
      { type: 'invalid_likert_value', question_code: 'L', count: 1 },
    ]);
    const csv = await call(`/surveys/${survey}/export?version=v_xlsx_2`, owner, context);
    assert.equal(csv.status, 200);
    assert.match(await csv.text(), /r_xlsx2,.*2\.5/);
  } finally {
    await run("UPDATE respondents SET name = 'Siswa Uji Dua' WHERE id = 'p_xlsx2'");
    await run("UPDATE answers SET value = 1 WHERE id = 'r_xlsx2_L'");
  }
});

test('XLSX gagal tertutup jika audit awal tidak bisa ditulis', async () => {
  const original = pool.query.bind(pool) as (sql: string, params?: unknown[]) => Promise<unknown>;
  const queries: string[] = [];
  const spy = mock.method(pool, 'query', async (sql: string, params?: unknown[]) => {
    queries.push(sql);
    if (/INSERT INTO audit_logs/i.test(sql)) throw new Error('Audit tidak dapat ditulis');
    return original(sql, params);
  });
  const logged = mock.method(console, 'error', () => {});
  try {
    await rejectDownload(await download('v_xlsx_2'), 500, 'internal_error');
    await rejectDownload(await downloadGeneral(survey, 'v_xlsx_2'), 500, 'internal_error');
    assert.ok(!queries.some((sql) => /\bFROM (responses|answers)\b/i.test(sql)));
  } finally {
    spy.mock.restore();
    logged.mock.restore();
  }
});

test('General workbook preserves mixed types, marks unresolved choices, and applies CSV essay entitlements per version', async () => {
  const created = await call('/surveys', owner, {}, { title: 'QA Excel tipe campuran' });
  assert.equal(created.status, 201);
  const id: string = (await created.json()).data.survey.id;
  await instrument(11, { choices: 'mixed' }, id);
  await instrument(12, { choices: 'mixed' }, id);
  await instrument(13, {}, id);
  await run("UPDATE questions SET type = 'short_text' WHERE id = 'v_xlsx_12_C'");
  await run("UPDATE question_options SET label = '001' WHERE id = 'v_xlsx_11_C_opt0'");
  await addResponse(11, 11, '', 2.5, '=1+1', id);
  await addResponse(12, 11, 'Campuran Dua', 4, null, id);
  await addResponse(13, 12, 'Campuran Tiga', 3, null, id);
  await addResponse(14, 11, 'Campuran Empat', 1, null, id);
  await addResponse(15, 13, 'Campuran Lima', 1, null, id);
  for (const [number, version, option, value, text, skipped] of [
    [11, 11, null, -2, null, 0],
    [12, 11, 'v_xlsx_12_C_opt0', -2, null, 0],
    [13, 12, null, null, '@literal', 0],
    [14, 11, 'v_xlsx_11_C_opt0', -2, null, 1],
  ] as const) {
    await run('INSERT INTO answers (id, response_id, question_id, question_code, option_id, value, text, skipped) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      `r_xlsx${number}_C`, `r_xlsx${number}`, `v_xlsx_${version}_C`, 'C', option, value, text, skipped);
  }

  const workbook = await generalWorkbook(await downloadGeneral(id));
  assert.deepEqual(workbook.data.header, [
    'name', '[Q][Likert] L - Seberapa nyaman?', '[Q][Essay] E - Ceritakan kendala',
    '[Q][Antarversi] C - Pilihan rahasia (v12; lihat panduan)', 'kalkulasi', 'kategori',
  ]);
  assert.deepEqual(workbook.data.rows, [
    [null, 2.5, '=1+1', '001', null, null],
    ['Campuran Dua', 4, null, '[Opsi tidak terbaca; nilai tersimpan: -2; referensi: v_xlsx_12_C_opt0]', null, null],
    ['Campuran Tiga', 3, null, '@literal', null, null],
    ['Campuran Empat', 1, null, null, null, null],
    ['Campuran Lima', 1, null, null, null, null],
  ]);
  assert.deepEqual(workbook.guide.rows.filter(([code]) => code === 'C'),
    [['C', 'v11 | Pilihan', 'Pilihan rahasia'], ['C', 'v12 | Essay', 'Pilihan rahasia']]);

  await rejectDownload(await downloadGeneral(id, 'all', officer), 403, 'forbidden_export');
  await run('UPDATE survey_settings SET allow_individual = 1 WHERE survey_id = ?', id);
  await run(
    "INSERT INTO access_grants (id, account_id, survey_id, can_read_individual, can_export, can_read_free_text) VALUES ('grant_general', 'u_petugas', ?, 0, 1, 0)", id,
  );
  await rejectDownload(await downloadGeneral(id, 'all', officer), 403, 'forbidden_export_individual');
  await run("UPDATE access_grants SET can_read_individual = 1 WHERE id = 'grant_general'");
  await rejectDownload(await downloadGeneral(id, 'all', officer, { ...context, 'X-Export-Recipient': '' }), 422, 'export_context_required');
  const restricted = await generalWorkbook(await downloadGeneral(id, 'all', officer));
  assert.deepEqual(restricted.data.header,
    ['name', '[Q][Likert] L - Seberapa nyaman?', '[Q][Pilihan] C - Pilihan rahasia', 'kalkulasi', 'kategori']);
  assert.equal(restricted.data.rows[0]![2], '001');
  assert.equal(restricted.data.rows[2]![2], null);
  assert.doesNotMatch(JSON.stringify(restricted), /=1\+1|@literal|Ceritakan kendala|v12 \| Essay/);
  const scoped = await generalWorkbook(await downloadGeneral(id, 'v_xlsx_12', officer));
  assert.deepEqual(scoped.data.header, ['name', '[Q][Likert] L - Seberapa nyaman?', 'kalkulasi', 'kategori']);
  const csv = await call(`/surveys/${id}/export?version=all`, officer, context);
  assert.equal(csv.status, 200);
  const [header, ...rows] = (await csv.text()).trimEnd().split('\r\n').map((line) => line.split(','));
  assert.deepEqual(restricted.metadata.header.slice(1), header!.filter((key) => !['respondent_name', 'L', 'C'].includes(key)));
  assert.deepEqual(rows.map((row) => row[header!.indexOf('C')]), ['-2', '-2', '', '', '']);
});

test('XLSX tidak bisa diselesaikan jika audit keberhasilan gagal ditulis', async () => {
  const original = pool.query.bind(pool) as (sql: string, params?: unknown[]) => Promise<unknown>;
  const spy = mock.method(pool, 'query', async (sql: string, params?: unknown[]) => {
    if (/INSERT INTO audit_logs/i.test(sql) && params?.[2] === 'Ekspor XLSX' && params?.[4] === 'berhasil') {
      throw new Error('Audit keberhasilan tidak dapat ditulis');
    }
    return original(sql, params);
  });
  const logged = mock.method(console, 'error', () => {});
  try {
    const result = await download('v_xlsx_2');
    assert.equal(result.status, 200);
    await assert.rejects(result.arrayBuffer());
  } finally {
    spy.mock.restore();
    logged.mock.restore();
  }
  const failure = await all<{ metadata: string }>(
    "SELECT metadata FROM audit_logs WHERE object = ? AND action = 'Ekspor XLSX' AND outcome = 'gagal'", `${survey} · v2`,
  );
  assert.ok(failure.some(({ metadata }) => JSON.parse(metadata).reason === 'stream_error'));
});

test('XLSX selesai jika respons baru masuk setelah validasi dan hanya memuatnya pada unduhan berikutnya', async () => {
  const firstChunk = Promise.withResolvers<ServerResponse>();
  const original = ServerResponse.prototype.write;
  let paused = false;
  const spy = mock.method(ServerResponse.prototype, 'write', function (this: ServerResponse, ...args: unknown[]) {
    const written: boolean = Reflect.apply(original, this, args);
    if (!paused && this.getHeader('Content-Type') === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
      paused = true;
      firstChunk.resolve(this);
      return false;
    }
    return written;
  });
  try {
    const result = await download('v_xlsx_2');
    assert.equal(result.status, 200);
    const stream = await firstChunk.promise;
    try {
      await withTx(() => addResponse(4, 2, 'Siswa Uji Baru', 4, 'Jawaban baru'));
    } finally {
      stream.emit('drain');
    }
    const xml = strFromU8(unzipSync(new Uint8Array(await result.arrayBuffer()))['xl/worksheets/sheet1.xml']!);
    assert.match(xml, /<dimension ref="A1:E2"/);
    assert.match(xml, /Siswa Uji Dua/);
    assert.doesNotMatch(xml, /Siswa Uji Baru/);
  } finally {
    spy.mock.restore();
  }

  const next = await download('v_xlsx_2');
  assert.equal(next.status, 200);
  const xml = strFromU8(unzipSync(new Uint8Array(await next.arrayBuffer()))['xl/worksheets/sheet1.xml']!);
  assert.match(xml, /<dimension ref="A1:E3"/);
  assert.match(xml, /Siswa Uji Baru/);
});

test('General workbook metadata uses the same snapshot as the data sheet', { timeout: 10_000 }, async () => {
  const metadataStart = Promise.withResolvers<ServerResponse>();
  const original = ServerResponse.prototype.write;
  let paused = false;
  const spy = mock.method(ServerResponse.prototype, 'write', function (this: ServerResponse, ...args: unknown[]) {
    const written: boolean = Reflect.apply(original, this, args);
    const [chunk] = args;
    if (!paused && chunk instanceof Uint8Array && Buffer.from(chunk).includes('xl/worksheets/sheet3.xml')) {
      paused = true;
      metadataStart.resolve(this);
      return false;
    }
    return written;
  });
  try {
    const workbook = generalWorkbook(await downloadGeneral(survey, 'v_xlsx_1'));
    const stream = await Promise.race([
      metadataStart.promise,
      workbook.then(() => { throw new Error('Metadata sheet did not stream'); }),
    ]);
    try {
      await run("UPDATE respondents SET email = 'snapshot-change@example.test' WHERE id = 'p_xlsx1'");
    } finally {
      stream.emit('drain');
    }
    const result = await workbook;
    assert.equal(result.data.rows[0]![0], '=1+1');
    assert.deepEqual(result.metadata.rows[0]!.slice(0, 4), [2, 'r_xlsx1', 'p_xlsx1', 'private1@example.test']);
  } finally {
    spy.mock.restore();
    await run("UPDATE respondents SET email = 'private1@example.test' WHERE id = 'p_xlsx1'");
  }
});

test('Technostress rejects all-single-choice and mixed published instruments, including a removed choice', async () => {
  const only = await instrument(7, { choices: 'only' });
  const mixed = await instrument(8, { choices: 'mixed' });
  const newer = await instrument(9);
  for (const version of [only, mixed, undefined]) {
    const error = await rejectDownload(await download(version), 409, 'xlsx_incompatible_instrument');
    assert.match(error.error, /Excel umum.*CSV/);
    assert.ok(error.details.issues.some((issue: { type: string; question_code: string; versions: number[] }) =>
      issue.type === 'unsupported_question_type' && issue.question_code === 'C'
      && issue.versions.includes(version === mixed ? 8 : 7)));
  }
  const scoped = await download(newer);
  assert.equal(scoped.status, 200, await scoped.clone().text());
  await scoped.arrayBuffer();
});

test('General workbook keeps the template layout and all six original choice labels per version', async (t) => {
  const artifactDir = await mkdtemp(join(tmpdir(), 'svara-export-xlsx-'));
  const previousArtifactDir = process.env.EXPORT_FILES_DIR;
  process.env.EXPORT_FILES_DIR = artifactDir;
  t.after(async () => {
    if (previousArtifactDir === undefined) delete process.env.EXPORT_FILES_DIR;
    else process.env.EXPORT_FILES_DIR = previousArtifactDir;
    await rm(artifactDir, { recursive: true, force: true });
  });
  const personal = await login('personal@svara.local');
  const created = await call('/surveys', personal, {}, { title: 'QA Excel pilihan tunggal' });
  assert.equal(created.status, 201);
  const id: string = (await created.json()).data.survey.id;
  await run('UPDATE survey_versions SET number = 10 WHERE survey_id = ?', id);
  for (const number of [1, 2]) {
    const version = `v_general_${number}`;
    const respondent = `p_general_${number}`;
    const response = `r_general_${number}`;
    const identity = {
      builtins: { name: number === 1 ? 'optional' : 'hidden', email: 'required', age: 'optional', gender: 'hidden' },
      custom: [{ key: 'id_class', label: 'Kelas', type: 'text', mode: 'optional', options: [] }],
    };
    await run(
      "INSERT INTO survey_versions (id, survey_id, number, status, notice_version, published_at, identity_schema) VALUES (?, ?, ?, 'closed', '1.0', ?, ?)",
      version, id, number, stamp, JSON.stringify(identity),
    );
    await run(
      "INSERT INTO respondents (id, source, email, name, age, custom_identity, created_at) VALUES (?, 'public_link', ?, ?, ?, ?, ?)",
      respondent, `${respondent}@example.test`, number === 1 ? null : 'Hidden name', 16 + number,
      JSON.stringify({ id_class: number === 1 ? '001' : '=1+1', id_private: 'Not in schema' }), stamp,
    );
    await run(
      "INSERT INTO responses (id, survey_id, version_id, respondent_id, collection_mode, identity_source, submitted_at, idempotency_key) VALUES (?, ?, ?, ?, 'standalone', 'local', ?, ?)",
      response, id, version, respondent, stamp, `key-${response}`,
    );
    for (let index = 1; index <= 6; index += 1) {
      const code = `Q0${index}`;
      const question = `${version}_${code}`;
      await run(
        "INSERT INTO questions (id, version_id, code, ord, type, required, section, section_key, label) VALUES (?, ?, ?, ?, 'single_choice', 0, 'Bagian 1', 'sec_general', ?)",
        question, version, code, index, index === 1 ? (number === 1 ? 'Moda ke sekolah?' : 'Moda pulang sekolah?') : `Pertanyaan ${index}`,
      );
      const legacy = index === 1 && number === 1;
      const value = legacy ? null : index + 10;
      // Both options can share a numeric value; the stored reference, not the value, selects the label.
      await run('INSERT INTO question_options (id, question_id, ord, label, value) VALUES (?, ?, 1, ?, ?), (?, ?, 2, ?, ?)',
        `${question}_first`, question, 'Wrong option', value, `${question}_selected`, question, `Label ${number}.${index}`, value);
      await run('INSERT INTO answers (id, response_id, question_id, question_code, option_id, value) VALUES (?, ?, ?, ?, ?, ?)',
        `${response}_${code}`, response, question, code, `${question}_selected`, value);
    }
  }

  const strict = await rejectDownload(
    await call(`/surveys/${id}/export?format=xlsx&version=v_general_1`, personal, context), 409, 'xlsx_incompatible_instrument',
  );
  assert.equal(strict.details.issues.filter((issue: { type: string }) => issue.type === 'unsupported_question_type').length, 6);
  await rejectDownload(await call(`/surveys/${id}/export?format=xlsx&version=v_general_2`, personal, context), 409, 'xlsx_incompatible_identity');

  const response = await downloadGeneral(id, 'all', personal);
  assert.equal(response.headers.get('content-disposition'), `attachment; filename="hasil-${id}-semua-versi-umum.xlsx"`);
  const workbook = await generalWorkbook(response);
  assert.deepEqual(workbook.data.header, [
    'name', '[Q][Pilihan] Q01 - Moda pulang sekolah? (v2; lihat panduan)', '[Q][Pilihan] Q02 - Pertanyaan 2',
    '[Q][Pilihan] Q03 - Pertanyaan 3', '[Q][Pilihan] Q04 - Pertanyaan 4', '[Q][Pilihan] Q05 - Pertanyaan 5',
    '[Q][Pilihan] Q06 - Pertanyaan 6', 'kalkulasi', 'kategori',
  ]);
  assert.deepEqual(workbook.data.rows, [
    [null, 'Label 1.1', 'Label 1.2', 'Label 1.3', 'Label 1.4', 'Label 1.5', 'Label 1.6', null, null],
    [null, 'Label 2.1', 'Label 2.2', 'Label 2.3', 'Label 2.4', 'Label 2.5', 'Label 2.6', null, null],
  ]);
  assert.deepEqual(workbook.guide.header, ['Komponen Kolom', 'Aturan Penulisan', 'Keterangan']);
  assert.match(JSON.stringify(workbook.guide), /bukan file impor Technostress/i);
  assert.deepEqual(workbook.guide.rows.filter(([code]) => code === 'Q01'),
    [['Q01', 'v1 | Pilihan', 'Moda ke sekolah?'], ['Q01', 'v2 | Pilihan', 'Moda pulang sekolah?']]);
  assert.deepEqual(workbook.metadata.header, [
    'baris_Data_Survei', 'response_id', 'respondent_id', 'respondent_email', 'respondent_age', 'respondent_custom.id_class',
    'survey_id', 'versi', 'assignment_id', 'collection_mode', 'identity_source', 'submitted_at', 'organisasi', 'cara_masuk',
  ]);
  assert.deepEqual(workbook.metadata.rows, [
    [2, 'r_general_1', 'p_general_1', 'p_general_1@example.test', 17, '001', id, 1, null, 'standalone', 'local', stamp, 'publik', 'tautan_umum'],
    [3, 'r_general_2', 'p_general_2', 'p_general_2@example.test', 18, '=1+1', id, 2, null, 'standalone', 'local', stamp, 'publik', 'tautan_umum'],
  ]);
  assert.equal((await get<{ total: number }>('SELECT COUNT(*) AS total FROM export_artifacts WHERE survey_id = ?', id))!.total, 0);
  const scoped = await generalWorkbook(await downloadGeneral(id, 'v_general_2', personal));
  assert.equal(scoped.data.header[1], '[Q][Pilihan] Q01 - Moda pulang sekolah?');
  assert.deepEqual(scoped.data.rows.map((row) => row.slice(0, 2)), [[null, 'Label 2.1']]);
  assert.ok(scoped.metadata.header.includes('survey_version'));
  assert.deepEqual(scoped.metadata.rows.map((row) => [row[0], row[1], row[7]]), [[2, 'r_general_2', 2]]);
  assert.doesNotMatch(JSON.stringify(scoped.guide), /Moda ke sekolah/);
  await rejectDownload(await downloadGeneral(id, 'v_xlsx_1', personal), 404, 'version_not_found');

  const audits = await all<{ action: string; outcome: string; metadata: string }>(
    'SELECT action, outcome, metadata FROM audit_logs WHERE object = ? ORDER BY at, action DESC', `${id} · semua versi`,
  );
  assert.deepEqual(audits.map(({ action, outcome }) => [action, outcome]), [['Mulai ekspor XLSX', 'dimulai'], ['Ekspor XLSX', 'berhasil']]);
  const success = JSON.parse(audits[1]!.metadata);
  assert.deepEqual([success.format, success.rows, success.recipient, success.purpose],
    ['xlsx_general', 2, context['X-Export-Recipient'], context['X-Export-Purpose']]);
  assert.doesNotMatch(JSON.stringify(audits), /@example\.test|Hidden name|Label 1\.1/);

  const csv = await call(`/surveys/${id}/export?format=csv&version=all`, personal, context);
  assert.equal(csv.status, 200);
  assert.equal(csv.headers.get('x-svara-export-email'), 'queued');
  const [header, ...lines] = (await csv.text()).replace(/^\uFEFF/, '').trimEnd().split('\r\n').map((line) => line.split(','));
  assert.deepEqual(workbook.metadata.header.slice(1), header!.filter((key) => key !== 'respondent_name' && !/^Q0\d$/.test(key)));
  for (const [index, line] of lines.entries()) {
    const entry = Object.fromEntries(header!.map((key, column) => [key, line[column]]));
    assert.equal(entry.response_id, workbook.metadata.rows[index]![1]);
    assert.equal(entry.respondent_email, workbook.metadata.rows[index]![3]);
    assert.equal(entry.respondent_name, '');
    assert.deepEqual(header!.filter((key) => /^Q\d/.test(key)).map((key) => entry[key]),
      index === 0 ? ['2', '12', '13', '14', '15', '16'] : ['11', '12', '13', '14', '15', '16']);
  }
});
