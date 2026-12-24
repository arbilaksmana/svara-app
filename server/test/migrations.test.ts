import { after, before, test } from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { Client } from 'pg';
import { closeTestDatabase, databaseUrl, indexExists, resetTestDatabase, tableCount } from './test-db.ts';
import { provisionOrganizationNotice } from '../notice-provisioning.ts';

async function appliedVersions(): Promise<string[]> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const result = await client.query<{ version: string }>('SELECT version FROM schema_migrations ORDER BY version');
    return result.rows.map((row) => row.version);
  } finally {
    await client.end();
  }
}

before(async () => {
  await resetTestDatabase();
});

after(async () => {
  await closeTestDatabase();
});

const HOT_PATH_INDEXES = ['ix_public_links_token_hash', 'ix_invitations_token_hash', 'ix_responses_version_submitted', 'ix_audit_org_at'];

const VERSIONS = [
  '001_initial.sql',
  '002_operational_indexes.sql',
  '003_public_link_uniqueness.sql',
  '004_account_consent.sql',
  '005_organizations.sql',
  '006_organization_profile.sql',
  '007_organization_invitations.sql',
  '008_organization_invitation_lifecycle.sql',
  '009_organization_invitation_expiry_backfill.sql',
  '010_consent_notice_source.sql',
  '011_integration_token_scope.sql',
  '012_consent_context_binding.sql',
  '013_consent_notice_backfill.sql',
  '014_public_link_close_reason.sql',
  '015_notice_source_catalog.sql',
  '016_data_request_retention.sql',
  '017_hot_path_indexes.sql',
  '018_notice_survey_profile_backfill.sql',
  '019_close_superseded_published_versions.sql',
  '020_guardian_evidence_moderation.sql',
  '021_access_grant_provenance.sql',
  '022_drop_plaintext_link_tokens.sql',
  '023_integration_token_expiry.sql',
  '024_survey_consent_requirement.sql',
  '025_drop_profile_legacy_consent_columns.sql',
  '026_assignments_survey_participant_uq.sql',
  '027_org_privacy_document.sql',
  '028_data_request_org_link.sql',
  '029_data_request_tracking.sql',
  '030_integration_token_consumer.sql',
  '031_integration_token_revocation.sql',
  '032_public_link_token_ciphertext.sql',
  '033_single_public_link_per_survey.sql',
  '034_consent_required_context.sql',
  '035_invitation_token_ciphertext.sql',
  '037_email_outbox.sql',
  '038_survey_rich_text_images.sql',
  '040_better_auth.sql',
  '041_auth_email_redaction.sql',
  '042_retention_file_deletions.sql',
  '043_invite_onboarding_dismissed.sql',
  '044_product_revisions.sql',
  '045_password_change_required.sql',
  '046_email_outbox_data_request_outcome.sql',
  '047_respondent_identity.sql',
  '048_platform_notice_content.sql',
  '049_identity_schema.sql',
  '050_survey_import_reviews.sql',
  '051_survey_version_text.sql',
  '052_survey_version_text_backfill.sql',
  '053_single_survey_draft.sql',
  '054_access_grant_expiry_utc.sql',
  '055_archived_invitations.sql',
  '056_responses_submitted_at_index.sql',
];

test('migrasi membuat 42 tabel aplikasi dan mencatat versi', async () => {
  assert.equal(await tableCount(), 42);
  const versions = await appliedVersions();
  assert.deepEqual(versions, VERSIONS);
});

test('migrasi kedua idempoten dan tidak menerapkan ulang', async () => {
  const { migrate } = await import('../migrate.ts');
  const applied = await migrate();
  assert.deepEqual(applied, []);
  assert.equal(await tableCount(), 42);
  assert.deepEqual(await appliedVersions(), VERSIONS);
});

test('047/049 mempertahankan email dan aturan identitas pada versi lama', async () => {
  const { migrate, resetSchema } = await import('../migrate.ts');
  await resetSchema();
  await migrate({ to: '046' });
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query("INSERT INTO respondents (id, source, email, created_at) VALUES ('p_identity_legacy', 'public_link', 'lama@example.test', '2026-01-01T00:00:00Z')");
    assert.deepEqual(await migrate(), VERSIONS.slice(VERSIONS.indexOf('047_respondent_identity.sql')));
    const result = await client.query("SELECT email, name, gender, age, custom_identity FROM respondents WHERE id = 'p_identity_legacy'");
    assert.deepEqual(result.rows, [{ email: 'lama@example.test', name: null, gender: null, age: null, custom_identity: {} }]);
    const columns = await client.query("SELECT column_name, column_default, is_nullable FROM information_schema.columns WHERE table_name = 'survey_versions' AND column_name IN ('identity_gender_enabled', 'identity_age_enabled', 'identity_schema') ORDER BY column_name");
    assert.deepEqual(columns.rows, [
      { column_name: 'identity_age_enabled', column_default: 'false', is_nullable: 'NO' },
      { column_name: 'identity_gender_enabled', column_default: 'false', is_nullable: 'NO' },
      { column_name: 'identity_schema', column_default: null, is_nullable: 'YES' },
    ]);
  } finally {
    await client.end();
  }
});

test('051/052 mengisi teks versi yang pernah terbit dari survei dan tetap menerima tulisan aplikasi lama', async () => {
  const { migrate, resetSchema } = await import('../migrate.ts');
  await resetSchema();
  await migrate({ to: '050' });
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  const versionTexts = async () => (await client.query('SELECT id, title, purpose, object_label, instructions FROM survey_versions ORDER BY id')).rows;
  try {
    const stamp = '2026-01-01T00:00:00Z';
    await client.query("INSERT INTO accounts (id, email, display_name, role, status, created_at) VALUES ('u_teks', 'teks@example.test', 'Teks', 'creator', 'active', $1)", [stamp]);
    await client.query("INSERT INTO profiles (id, organization_name, organization_type, policy_url, terms_url, notice_version, synthetic_placeholder) VALUES ('p_teks', 'Org', 'yayasan', '/privacy', '/terms', '1.0', 0)");
    await client.query("INSERT INTO surveys (id, owner_id, profile_id, title, purpose, object_label, instructions, status, created_at, updated_at) VALUES ('s_teks', 'u_teks', 'p_teks', 'Judul', 'Tujuan', 'Objek', '', 'published', $1, $1), ('s_draf', 'u_teks', 'p_teks', 'Draf', '', '', '', 'draft', $1, $1)", [stamp]);
    const insertVersion = 'INSERT INTO survey_versions (id, survey_id, number, status, notice_version, published_at, closed_at) VALUES ($1, $2, $3, $4, $5, $6, $7)';
    await client.query(insertVersion, ['v1', 's_teks', 1, 'closed', '1.0', stamp, stamp]);
    await client.query(insertVersion, ['v2', 's_teks', 2, 'published', '1.0', stamp, null]);
    await client.query(insertVersion, ['v3', 's_teks', 3, 'draft', '1.0', null, null]);
    await client.query(insertVersion, ['w1', 's_draf', 1, 'draft', '1.0', null, null]);

    assert.deepEqual(await migrate({ to: '052' }), ['051_survey_version_text.sql', '052_survey_version_text_backfill.sql']);
    const text = { title: 'Judul', purpose: 'Tujuan', object_label: 'Objek', instructions: '' };
    const empty = { title: null, purpose: null, object_label: null, instructions: null };
    assert.deepEqual(await versionTexts(), [{ id: 'v1', ...text }, { id: 'v2', ...text }, { id: 'v3', ...empty }, { id: 'w1', ...empty }]);

    // Pernyataan SQL aplikasi lama tetap berlaku pada skema baru.
    await client.query(insertVersion, ['v4', 's_teks', 4, 'draft', '1.0', null, null]);
    await client.query("UPDATE survey_versions SET status = 'published', published_at = $1 WHERE id = 'v4'", [stamp]);
    assert.deepEqual((await versionTexts()).find((row) => row.id === 'v4'), { id: 'v4', ...empty });
  } finally {
    await client.end();
  }
});

test('048 mengganti kolom notice bertanda templat dan mempertahankan yang sudah disesuaikan', async () => {
  const { migrate, resetSchema } = await import('../migrate.ts');
  await resetSchema();
  await migrate({ to: '047' });
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const noticeCols = 'id, version, effective_date, purpose, data_categories, module15_usage, retention_text, recipients, contact, rights, child_data_text, cross_border_text, created_at';
    const mark = '[Templat awal: wajib ditinjau pengelola platform; bukan teks hukum final]';
    // Baris platform: purpose sudah ditinjau pengelola, kolom lain masih templat.
    await client.query(
      `INSERT INTO platform_notices (${noticeCols}) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        'pn_1_0', '1.0', '2026-12-10',
        'Tujuan yang sudah ditinjau pengelola.',
        `${mark} jawaban`, `${mark} modul`, `${mark} retensi`, `${mark} penerima`,
        `${mark} kontak`, `${mark} hak`, `${mark} anak`, `${mark} lintas`, '2026-12-10T00:00:00Z',
      ],
    );
    // Salinan organisasi yang masih templat penuh ikut diganti.
    await client.query(
      "INSERT INTO organizations (id, name, organization_type, policy_url, terms_url, created_at) VALUES ('org_x', 'Org X', 'yayasan', '/privacy', '/terms', '2026-12-10T00:00:00Z')",
    );
    await client.query(
      `INSERT INTO organization_notices (${noticeCols.replace('id,', 'id, organization_id,')}) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        'on_orgx_1_0', 'org_x', '1.0', '2026-12-10',
        `${mark} tujuan`, `${mark} jawaban`, `${mark} modul`, `${mark} retensi`, `${mark} penerima`,
        `${mark} kontak`, `${mark} hak`, `${mark} anak`, `${mark} lintas`, '2026-12-10T00:00:00Z',
      ],
    );
    assert.deepEqual(await migrate({ to: '048' }), ['048_platform_notice_content.sql']);
    const platform = await client.query('SELECT purpose, data_categories, contact FROM platform_notices WHERE id = $1', ['pn_1_0']);
    assert.equal(platform.rows[0]!.purpose, 'Tujuan yang sudah ditinjau pengelola.', 'kolom hasil tinjauan tidak ditimpa');
    assert.match(platform.rows[0]!.data_categories, /^Nama, alamat email/, 'kolom templat diganti konten final');
    assert.doesNotMatch(platform.rows[0]!.contact, /Templat awal/);
    const org = await client.query('SELECT purpose, rights FROM organization_notices WHERE id = $1', ['on_orgx_1_0']);
    assert.match(org.rows[0]!.purpose, /^Tanggapan Anda dikumpulkan/, 'salinan organisasi ikut diganti');
    assert.doesNotMatch(org.rows[0]!.rights, /Templat awal/);
    // Idempoten: menjalankan ulang tidak mengubah apa pun karena penanda sudah hilang.
    assert.deepEqual(await migrate({ to: '048' }), []);
    const again = await client.query('SELECT data_categories FROM platform_notices WHERE id = $1', ['pn_1_0']);
    assert.match(again.rows[0]!.data_categories, /^Nama, alamat email/);
  } finally {
    await client.end();
  }
});

test('upgrade path 001 → terbaru mempertahankan data dan menambah indeks operasional', async () => {
  const { migrate, resetSchema } = await import('../migrate.ts');
  await resetSchema();
  assert.deepEqual(await migrate({ to: '001' }), ['001_initial.sql']);
  assert.equal(await indexExists('ix_sessions_expires'), false, 'indeks 002 belum ada');
  assert.equal(await indexExists('ix_responses_version_submitted'), false, 'indeks 017 belum ada');

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query(
      "INSERT INTO accounts (id, email, display_name, role, status, password_hash, created_at) VALUES ('u_upgrade', 'upgrade@example.org', 'Upgrade', 'creator', 'active', 'scrypt$x$y', '2026-11-01T00:00:00Z')",
    );
  } finally {
    await client.end();
  }

  assert.deepEqual(await migrate(), [
    ...VERSIONS.slice(1),
  ]);
  assert.equal(await indexExists('ix_sessions_expires'), false, 'tabel sessions legacy dihapus oleh 040');
  assert.equal(await indexExists('session_token_uidx'), true, 'sesi Better Auth memakai indeks token baru');
  assert.equal(await indexExists('ix_audit_actor_at'), true);
  assert.equal(await indexExists('ux_public_links_survey_version'), true);
  for (const name of HOT_PATH_INDEXES) assert.equal(await indexExists(name), true, `${name} dibuat oleh 017`);

  const verify = new Client({ connectionString: databaseUrl });
  await verify.connect();
  try {
    const row = await verify.query<{ email: string; consent_version: string | null; consent_accepted_at: string | null; password_change_required: boolean }>(
      'SELECT email, consent_version, consent_accepted_at, password_change_required FROM accounts WHERE id = $1',
      ['u_upgrade'],
    );
    assert.equal(row.rows[0]?.email, 'upgrade@example.org', 'data lama tetap ada setelah upgrade');
    assert.equal(row.rows[0]?.consent_version, null, 'akun lama tidak memiliki bukti persetujuan versi baru');
    assert.equal(row.rows[0]?.consent_accepted_at, null);
    assert.equal(row.rows[0]?.password_change_required, false, 'akun lama tidak pernah dipaksa rotasi sandi');

    const tenancy = await verify.query<{ organization_id: string | null }>(
      'SELECT organization_id FROM accounts WHERE id = $1',
      ['u_upgrade'],
    );
    assert.equal(tenancy.rows[0]?.organization_id, null, 'akun lama tetap valid tanpa organisasi');
  } finally {
    await verify.end();
  }
});

test('upgrade 008 → 009 mengisi expires_at lama dengan created_at + 14 hari lalu mewajibkannya', async () => {
  const { migrate, resetSchema } = await import('../migrate.ts');
  await resetSchema();
  await migrate({ to: '008' });

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query(
      "INSERT INTO accounts (id, email, display_name, role, status, password_hash, created_at) VALUES ('u_exp', 'exp@example.org', 'Exp', 'org_admin', 'active', 'scrypt$x$y', '2026-11-01T00:00:00.000Z')",
    );
    await client.query(
      "INSERT INTO organizations (id, name, organization_type, policy_url, terms_url, created_at) VALUES ('org_exp', 'Org', 'Sekolah', '/p', '/t', '2026-11-01T00:00:00.000Z')",
    );
    await client.query(
      `INSERT INTO organization_invitations (id, organization_id, code, created_by, created_at, expires_at)
       VALUES ('oi_legacy_null', 'org_exp', 'ORG-LAMA-TANPA-BATAS', 'u_exp', '2026-11-01T00:00:00.000Z', NULL),
              ('oi_legacy_set', 'org_exp', 'ORG-LAMA-PUNYA-BATAS', 'u_exp', '2026-11-01T00:00:00.000Z', '2026-11-05T00:00:00.000Z')`,
    );
  } finally {
    await client.end();
  }

  assert.deepEqual(await migrate(), VERSIONS.slice(8));

  const verify = new Client({ connectionString: databaseUrl });
  await verify.connect();
  try {
    const rows = await verify.query<{ id: string; expires_at: string }>(
      'SELECT id, expires_at FROM organization_invitations ORDER BY id',
    );
    assert.deepEqual(rows.rows, [
      { id: 'oi_legacy_null', expires_at: '2026-11-15T00:00:00.000Z' },
      { id: 'oi_legacy_set', expires_at: '2026-11-05T00:00:00.000Z' },
    ]);
    await assert.rejects(
      verify.query(
        `INSERT INTO organization_invitations (id, organization_id, code, created_by, created_at)
         VALUES ('oi_new_null', 'org_exp', 'ORG-BARU-TANPA-BATAS', 'u_exp', '2026-11-01T00:00:00.000Z')`,
      ),
      (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === '23502',
      'expires_at NOT NULL menolak undangan tanpa masa berlaku',
    );
  } finally {
    await verify.end();
  }
});

test('024: kebutuhan bukti persetujuan pindah ke survei, mode profil organisasi dibuang', async () => {
  const { migrate, resetSchema } = await import('../migrate.ts');
  await resetSchema();
  await migrate({ to: '023' });

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    // Bentuk baris main: mode persetujuan di profil organisasi, survei belum punya kolom sendiri.
    await client.query(
      `INSERT INTO accounts (id, email, display_name, role, status, password_hash, created_at)
       VALUES ('u_c24', 'c24@example.org', 'C24', 'creator', 'active', 'scrypt$x$y', '2026-11-01T00:00:00Z')`,
    );
    await client.query(
      `INSERT INTO organizations (id, name, organization_type, policy_url, terms_url, created_at, respondent_age_category, consent_mode)
       VALUES ('org_c24', 'Org C24', 'organization', '/p', '/t', '2026-11-01T00:00:00Z', 'minor', 'guardian')`,
    );
    await client.query(
      `INSERT INTO profiles (id, organization_name, organization_type, respondent_age_category, consent_mode, policy_url, terms_url, notice_version)
       VALUES ('p_c24', 'Org C24', 'organization', 'minor', 'guardian', '/p', '/t', '1.0')`,
    );
    await client.query(
      `INSERT INTO surveys (id, owner_id, profile_id, organization_id, title, purpose, object_label, instructions, status, created_at, updated_at)
       VALUES ('s_c24', 'u_c24', 'p_c24', 'org_c24', 'Survei', '', '', '', 'draft', 'now', 'now')`,
    );
  } finally {
    await client.end();
  }

  assert.deepEqual(await migrate(), VERSIONS.slice(VERSIONS.indexOf('024_survey_consent_requirement.sql')));

  const verify = new Client({ connectionString: databaseUrl });
  await verify.connect();
  try {
    const column = await verify.query(
      "SELECT 1 FROM information_schema.columns WHERE table_name = 'organizations' AND column_name = 'consent_mode'",
    );
    assert.deepEqual(column.rows, [], 'organizations.consent_mode dibuang');
    const survey = await verify.query<{ consent_required: string }>("SELECT consent_required FROM surveys WHERE id = 's_c24'");
    assert.equal(survey.rows[0]?.consent_required, 'tidak', 'survei lama mulai tanpa kewajiban bukti');
    await verify.query("UPDATE surveys SET consent_required = 'wajib_upload' WHERE id = 's_c24'");
    await assert.rejects(
      verify.query("UPDATE surveys SET consent_required = 'wajib' WHERE id = 's_c24'"),
      (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === '23514',
      'CHECK menolak nilai di luar tidak/wajib_upload',
    );
  } finally {
    await verify.end();
  }
});

test('025: kolom warisan persetujuan/usia di profiles dibuang', async () => {
  const { migrate, resetSchema } = await import('../migrate.ts');
  await resetSchema();
  await migrate({ to: '024' });

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    // Bentuk baris setelah 024: profil masih memegang kolom warisan yang diisi netral kode lama.
    await client.query(
      `INSERT INTO profiles (id, organization_name, organization_type, respondent_age_category, consent_mode, policy_url, terms_url, notice_version)
       VALUES ('p_c25', 'Org C25', 'organization', 'adult', 'self', '/p', '/t', '1.0')`,
    );
  } finally {
    await client.end();
  }

  assert.deepEqual(await migrate(), VERSIONS.slice(VERSIONS.indexOf('025_drop_profile_legacy_consent_columns.sql')));

  const verify = new Client({ connectionString: databaseUrl });
  await verify.connect();
  try {
    const remaining = await verify.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'profiles'
          AND column_name IN ('respondent_age_category', 'consent_mode')
        ORDER BY column_name`,
    );
    assert.deepEqual(remaining.rows, [], 'kolom warisan di profiles tidak tersisa');
    const orgColumn = await verify.query(
      `SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'organizations'
          AND column_name = 'respondent_age_category'`,
    );
    assert.deepEqual(orgColumn.rows, [], 'organizations.respondent_age_category dibuang');
    const profile = await verify.query<{ id: string; organization_name: string }>(
      "SELECT id, organization_name FROM profiles WHERE id = 'p_c25'",
    );
    assert.deepEqual(profile.rows, [{ id: 'p_c25', organization_name: 'Org C25' }], 'baris profil tetap utuh tanpa kolom warisan');
  } finally {
    await verify.end();
  }
});

test('foreign key dan unique constraint ditegakkan Postgres', async () => {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await assert.rejects(
      client.query(
        "INSERT INTO surveys (id, owner_id, profile_id, title, purpose, object_label, instructions, status, created_at, updated_at) VALUES ('s_bad', 'u_missing', 'p_missing', 'x', '', '', '', 'draft', 'now', 'now')",
      ),
      (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === '23503',
    );
    await client.query(
      "INSERT INTO accounts (id, email, display_name, role, status, created_at) VALUES ('u_dup', 'dup@example.org', 'Dup', 'creator', 'active', '2026-11-01T00:00:00Z')",
    );
    await assert.rejects(
      client.query(
        "INSERT INTO accounts (id, email, display_name, role, status, created_at) VALUES ('u_dup2', 'dup@example.org', 'Dup 2', 'creator', 'active', '2026-11-01T00:00:00Z')",
      ),
      (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === '23505',
    );

    await client.query(
      "INSERT INTO profiles (id, organization_name, organization_type, policy_url, terms_url, retention_days, data_request_contact, cross_border_transfer, notice_version, synthetic_placeholder) VALUES ('p_pub', 'Org', 'Sekolah', '/p', '/t', 30, 'x', 0, 'v1', 1)",
    );
    await client.query(
      "INSERT INTO surveys (id, owner_id, profile_id, title, purpose, object_label, instructions, status, created_at, updated_at) VALUES ('s_pub', 'u_dup', 'p_pub', 'x', '', '', '', 'draft', 'now', 'now')",
    );
    await client.query(
      "INSERT INTO survey_versions (id, survey_id, number, status, notice_version) VALUES ('v_pub', 's_pub', 1, 'draft', 'v1')",
    );
    await client.query(
      "INSERT INTO public_links (id, survey_id, version_id, token_hash, label, status, expires_at, created_at) VALUES ('pl_pub1', 's_pub', 'v_pub', 'hash1', 'L', 'active', NULL, 'now')",
    );
    await assert.rejects(
      client.query(
        "INSERT INTO public_links (id, survey_id, version_id, token_hash, label, status, expires_at, created_at) VALUES ('pl_pub2', 's_pub', 'v_pub', 'hash2', 'L', 'active', NULL, 'now')",
      ),
      (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === '23505',
    );
  } finally {
    await client.end();
  }
});

/**
 * Organisasi + survei terbit + tautan publik tanpa seed demo. Nama organisasi sengaja sama dengan profil
 * legacy agar aturan nama 013 teruji; data main yang namanya tidak cocok diuji di notice-upgrade.test.ts.
 */
async function seedUpgradedDeployment(): Promise<void> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query(`
      INSERT INTO profiles (id, organization_name, organization_type, respondent_age_category, consent_mode,
        policy_url, terms_url, retention_days, data_request_contact, cross_border_transfer, notice_version, synthetic_placeholder)
      VALUES ('p_deploy', 'Yayasan Nyata', 'organization', 'adult', 'self', '/p', '/t', 30, 'privasi@nyata.id', 0, '1.0', 0),
             ('p_platform', 'Svara', 'platform', 'adult', 'self', '/p', '/t', NULL, 'privasi@svara.id', 0, '2.0', 0);
      INSERT INTO notices (id, profile_id, version, effective_date, purpose, data_categories, module15_usage,
        retention_text, recipients, contact, rights, child_data_text, cross_border_text, synthetic_placeholder)
      VALUES ('n_deploy', 'p_deploy', '1.0', '2026-01-05', 'Tujuan nyata', 'Kat nyata', 'Mod nyata', 'Retensi nyata',
              'Penerima nyata', 'privasi@nyata.id', 'Hak nyata', 'Anak nyata', 'Lintas nyata', 0),
             ('n_platform', 'p_platform', '2.0', '2026-02-01', 'Tujuan platform', 'Kat platform', 'Mod platform',
              'Retensi platform', 'Penerima platform', 'privasi@svara.id', 'Hak platform', 'Anak platform',
              'Lintas platform', 0);
      INSERT INTO accounts (id, email, display_name, role, status, password_hash, created_at)
      VALUES ('u_real', 'real@nyata.id', 'Real', 'org_admin', 'active', 'scrypt$x$y', '2026-11-01T00:00:00Z');
      INSERT INTO organizations (id, name, organization_type, policy_url, terms_url, data_request_contact,
        cross_border_transfer, notice_version, created_at)
      VALUES ('org_real', 'Yayasan Nyata', 'organization', '/p', '/t', 'privasi@nyata.id', 0, '1.0', '2026-11-01T00:00:00Z');
      INSERT INTO platform_profile (id, organization_name, organization_type, policy_url, terms_url, data_request_contact,
        cross_border_transfer, notice_version, updated_at)
      VALUES ('platform', 'Svara', 'platform', '/p', '/t', 'privasi@svara.id', 0, '2.0', '2026-11-01T00:00:00Z');
      INSERT INTO surveys (id, owner_id, profile_id, organization_id, title, purpose, object_label, instructions,
        status, created_at, updated_at)
      VALUES ('s_real', 'u_real', 'p_deploy', 'org_real', 'Survei nyata', 'Tujuan', 'Objek', 'Instruksi',
              'published', '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z');
      INSERT INTO survey_versions (id, survey_id, number, status, notice_version, published_at)
      VALUES ('v_real', 's_real', 1, 'published', '1.0', '2026-11-01T00:00:00Z');
      UPDATE surveys SET current_version_id = 'v_real' WHERE id = 's_real';
    `);
    // Kolom `token` mentah (SEC-10) masih ada bila helper dipanggil sebelum 022; setelah 022 hanya
    // `token_hash` yang diterima.
    const legacyToken = await client.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'public_links' AND column_name = 'token'",
    );
    await client.query(
      legacyToken.rowCount
        ? `INSERT INTO public_links (id, survey_id, version_id, token, token_hash, label, status, expires_at, created_at)
           VALUES ('pl_real', 's_real', 'v_real', 'token-nyata', $1, 'Umum', 'active', NULL, '2026-11-01T00:00:00Z')`
        : `INSERT INTO public_links (id, survey_id, version_id, token_hash, label, status, expires_at, created_at)
           VALUES ('pl_real', 's_real', 'v_real', $1, 'Umum', 'active', NULL, '2026-11-01T00:00:00Z')`,
      [createHash('sha256').update('token-nyata').digest('hex')],
    );
  } finally {
    await client.end();
  }
}

interface NoticeColumns {
  version: string;
  effective_date: string;
  purpose: string;
  data_categories: string;
  module15_usage: string;
  retention_text: string;
  recipients: string;
  contact: string;
  rights: string;
  child_data_text: string;
  cross_border_text: string;
}

const NOTICE_FIELDS = [
  'version', 'effective_date', 'purpose', 'data_categories', 'module15_usage', 'retention_text', 'recipients',
  'contact', 'rights', 'child_data_text', 'cross_border_text',
] as const;

function noticeValues(row: NoticeColumns): string[] {
  return NOTICE_FIELDS.map((field) => row[field]);
}

const LEGACY_DEPLOY_NOTICE = [
  '1.0', '2026-01-05', 'Tujuan nyata', 'Kat nyata', 'Mod nyata', 'Retensi nyata', 'Penerima nyata',
  'privasi@nyata.id', 'Hak nyata', 'Anak nyata', 'Lintas nyata',
];

test('upgrade 010 → 013 mengisi notice lingkup organisasi dan platform dari notice legacy', async () => {
  const { migrate, resetSchema } = await import('../migrate.ts');
  await resetSchema();
  await migrate({ to: '010' });
  await seedUpgradedDeployment();

  assert.deepEqual(await migrate(), VERSIONS.slice(10));

  const after = new Client({ connectionString: databaseUrl });
  await after.connect();
  try {
    const orgRows = await after.query<NoticeColumns>(
      `SELECT ${NOTICE_FIELDS.join(', ')} FROM organization_notices WHERE organization_id = 'org_real'`,
    );
    assert.deepEqual(orgRows.rows.map(noticeValues), [LEGACY_DEPLOY_NOTICE], 'notice organisasi = notice legacy yang tadinya tampil');
    const platformRows = await after.query<NoticeColumns & { id: string }>(
      `SELECT id, ${NOTICE_FIELDS.join(', ')} FROM platform_notices`,
    );
    assert.deepEqual(platformRows.rows.map((row) => row.id), ['pn_2_0']);
    assert.deepEqual(platformRows.rows.map(noticeValues), [[
      '2.0', '2026-02-01', 'Tujuan platform', 'Kat platform', 'Mod platform', 'Retensi platform',
      'Penerima platform', 'privasi@svara.id', 'Hak platform', 'Anak platform', 'Lintas platform',
    ]]);
  } finally {
    await after.end();
  }
});

test('013 idempoten dan tidak menimpa notice yang disesuaikan pengelola', async () => {
  const { migrate } = await import('../migrate.ts');
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query("UPDATE organization_notices SET rights = 'Hak disesuaikan' WHERE organization_id = 'org_real'");
    const before = await client.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM organization_notices');
    assert.deepEqual(await migrate(), []);
    await client.query('BEGIN');
    try {
      await client.query("DELETE FROM schema_migrations WHERE version = '013_consent_notice_backfill.sql'");
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
    assert.deepEqual(await migrate(), ['013_consent_notice_backfill.sql'], 'menerapkan ulang 013');
    const rows = await client.query<{ rights: string }>('SELECT rights FROM organization_notices ORDER BY id');
    assert.deepEqual(rows.rows, [{ rights: 'Hak disesuaikan' }], 'baris tidak berlipat dan isi tidak ditimpa');
    assert.equal((await client.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM organization_notices')).rows[0]?.c, before.rows[0]?.c);
    assert.equal((await client.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM platform_notices')).rows[0]?.c, 1);
  } finally {
    await client.end();
  }
});

test('organisasi baru setelah migrasi mendapat notice dari jalur provisioning yang sama', async () => {
  // Jalur provisioning butuh katalog 015; suite ini sengaja berhenti di 013 (lihat VERSIONS.slice(10))
  // untuk menguji backfill, jadi pindah ke schema terbaru dulu agar organisasi baru diuji seperti di produksi.
  const { migrate } = await import('../migrate.ts');
  await migrate();
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query(`
      INSERT INTO organizations (id, name, organization_type, policy_url, terms_url, data_request_contact,
        cross_border_transfer, notice_version, created_at)
      VALUES ('org_kedua', 'Yayasan Nyata', 'organization', '/p', '/t', 'privasi@nyata.id', 0, '1.0', '2026-11-22T00:00:00Z');
      INSERT INTO surveys (id, owner_id, profile_id, organization_id, title, purpose, object_label, instructions,
        status, created_at, updated_at)
      VALUES ('s_kedua', 'u_real', 'p_deploy', 'org_kedua', 'Survei kedua', 'Tujuan', 'Objek', 'Instruksi',
              'published', '2026-11-22T00:00:00Z', '2026-11-22T00:00:00Z');
      INSERT INTO survey_versions (id, survey_id, number, status, notice_version, published_at)
      VALUES ('v_kedua', 's_kedua', 1, 'published', '1.0', '2026-11-22T00:00:00Z');
    `);

    assert.equal(await provisionOrganizationNotice('org_kedua', 'Tidak Ada Profil'), 0, 'tanpa padanan tidak ada notice');
    assert.equal(await provisionOrganizationNotice('org_kedua', 'Yayasan Nyata'), 1);
    assert.equal(await provisionOrganizationNotice('org_kedua', 'Yayasan Nyata'), 0, 'provisioning ulang tidak menggandakan notice');
    // Aturan nama+tipe 013 hanya berlaku untuk organisasi yang sudah ada; organisasi baru memakai
    // padanan profil legacy yang dipilih eksplisit. org_real (dari 013) tidak ikut berubah.
    const notices = await client.query<{ organization_id: string; version: string; rights: string }>(
      "SELECT organization_id, version, rights FROM organization_notices WHERE organization_id = 'org_kedua'",
    );
    assert.deepEqual(notices.rows, [{ organization_id: 'org_kedua', version: '1.0', rights: 'Hak nyata' }]);
  } finally {
    await client.end();
  }
});

test('upgrade 016 → 017 menambah indeks jalur panas tanpa mengubah data dan aman diterapkan ulang', async () => {
  const { migrate, resetSchema } = await import('../migrate.ts');
  await resetSchema();
  await migrate({ to: '016' });
  await seedUpgradedDeployment();
  for (const name of HOT_PATH_INDEXES) assert.equal(await indexExists(name), false, `${name} belum ada di 016`);

  assert.deepEqual(await migrate(), VERSIONS.slice(16));
  for (const name of HOT_PATH_INDEXES) assert.equal(await indexExists(name), true, `${name} dibuat oleh 017`);

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const link = await client.query<{ id: string }>('SELECT id FROM public_links WHERE token_hash = $1', [
      createHash('sha256').update('token-nyata').digest('hex'),
    ]);
    assert.deepEqual(link.rows, [{ id: 'pl_real' }], 'tautan lama tetap ditemukan lewat token_hash');
    assert.deepEqual(await migrate(), [], 'migrasi kedua tidak menerapkan ulang 017');
    await client.query("DELETE FROM schema_migrations WHERE version = '017_hot_path_indexes.sql'");
    assert.deepEqual(await migrate(), ['017_hot_path_indexes.sql'], 'IF NOT EXISTS: 017 dapat diterapkan ulang tanpa galat');
    const indexes = await client.query<{ c: number }>(
      "SELECT COUNT(*)::int AS c FROM pg_indexes WHERE schemaname = 'public' AND indexname = ANY($1)",
      [HOT_PATH_INDEXES],
    );
    assert.equal(indexes.rows[0]?.c, HOT_PATH_INDEXES.length, 'indeks tidak berlipat');
  } finally {
    await client.end();
  }
  assert.deepEqual(await appliedVersions(), VERSIONS);
});

/**
 * Checksum 019 yang tercatat oleh versi lama (sebelum perbaikan cast expires_at). Nilai ini berasal dari
 * riwayat isi migrasi, bukan dihitung ulang oleh kode yang diuji.
 */
const LEGACY_019_CHECKSUM = '2fb61d46618321c3d558881cea7031ef552d70ecdd4a380fa5e812de28e3bcab';
const VERSION_019 = '019_close_superseded_published_versions.sql';

async function setStoredChecksum(version: string, checksum: string): Promise<void> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query('UPDATE schema_migrations SET checksum = $1 WHERE version = $2', [checksum, version]);
  } finally {
    await client.end();
  }
}

async function storedChecksum(version: string): Promise<string | undefined> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const result = await client.query<{ checksum: string }>('SELECT checksum FROM schema_migrations WHERE version = $1', [version]);
    return result.rows[0]?.checksum;
  } finally {
    await client.end();
  }
}

test('NEW-PO-02: start menolak 019 yang isinya berubah, repair eksplisit mencetak diff dan memulihkan', async () => {
  const { migrate } = await import('../migrate.ts');
  const { repairChecksum } = await import('../migration-repair.ts');

  await setStoredChecksum(VERSION_019, LEGACY_019_CHECKSUM);
  await assert.rejects(
    () => migrate(),
    /019_close_superseded_published_versions\.sql sudah diterapkan dengan isi berbeda\. Buat migrasi baru\./,
    'start wajib menolak checksum yang tidak cocok',
  );

  await assert.rejects(
    () => repairChecksum({ version: VERSION_019, acceptChecksum: 'checksum-yang-salah' }),
    /--accept/,
    'repair wajib menolak bila pemanggil tidak menyebut checksum tersimpan',
  );

  const repaired = await repairChecksum({ version: VERSION_019, acceptChecksum: LEGACY_019_CHECKSUM });
  assert.equal(repaired.previousChecksum, LEGACY_019_CHECKSUM);
  assert.notEqual(repaired.checksum, LEGACY_019_CHECKSUM);
  assert.match(repaired.diff, /^\+.*pg_input_is_valid\(expires_at, 'timestamptz'\)/m, 'diff memuat baris baru');
  assert.match(repaired.diff, /^-.*expires_at IS NULL OR expires_at::timestamptz >= now\(\)/m, 'diff memuat baris lama');
  assert.ok(repaired.auditId, 'reparasi tercatat sebagai baris audit');
  assert.match(repaired.auditId, /^aud_/);
  assert.deepEqual(await migrate(), [], 'start berjalan lagi tanpa menerapkan ulang migrasi');

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const audit = await client.query<{ actor: string; object: string; metadata: string }>(
      "SELECT actor, object, metadata FROM audit_logs WHERE id = $1",
      [repaired.auditId],
    );
    assert.equal(audit.rows[0]?.actor, 'operator:db-repair-checksum');
    assert.equal(audit.rows[0]?.object, VERSION_019);
    assert.match(audit.rows[0]?.metadata ?? '', /2fb61d46/, 'audit menyimpan checksum lama');
  } finally {
    await client.end();
  }
});

test('NEW-PO-02: versi tanpa jalur reparasi tetap menolak checksum yang berubah', async () => {
  const { migrate } = await import('../migrate.ts');
  const { repairChecksum } = await import('../migration-repair.ts');
  const version = '018_notice_survey_profile_backfill.sql';
  const original = await storedChecksum(version);
  assert.ok(original);
  const bogus = 'f'.repeat(64);
  await setStoredChecksum(version, bogus);
  try {
    await assert.rejects(() => migrate(), /sudah diterapkan dengan isi berbeda/);
    await assert.rejects(
      () => repairChecksum({ version, acceptChecksum: bogus }),
      /tidak terdaftar/,
      'hanya versi yang terdaftar yang boleh direparasi',
    );
  } finally {
    await setStoredChecksum(version, original);
  }
  assert.deepEqual(await migrate(), [], 'pemulihan manual mengembalikan start normal');
});

test('model terbaru tidak memiliki kolom masa tenggang accept_until', async () => {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const columns = await client.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'survey_versions' AND column_name = 'accept_until'",
    );
    assert.deepEqual(columns.rows, [], 'masa tenggang 24 jam dihapus atas keputusan owner');
  } finally {
    await client.end();
  }
});


test('033: satu tautan aktif per survei dan tautan aktif lama menjadi alias superseded', async () => {
  const { migrate, resetSchema } = await import('../migrate.ts');
  await resetSchema();
  await migrate({ to: '032' });
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query(`
      INSERT INTO accounts (id, email, display_name, role, status, password_hash, created_at)
      VALUES ('u_l33', 'l33@example.org', 'L33', 'creator', 'active', 'scrypt$x$y', '2026-11-01T00:00:00Z');
      INSERT INTO profiles (id, organization_name, organization_type, policy_url, terms_url, notice_version, synthetic_placeholder)
      VALUES ('p_l33', 'Org L33', 'organization', '/p', '/t', '1.0', 1);
      INSERT INTO surveys (id, owner_id, profile_id, title, purpose, object_label, instructions, status, created_at, updated_at)
      VALUES ('s_l33', 'u_l33', 'p_l33', 'Survei L33', '', '', '', 'published', '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z');
      INSERT INTO survey_versions (id, survey_id, number, status, notice_version, published_at, closed_at)
      VALUES ('v_l33_1', 's_l33', 1, 'closed', '1.0', '2026-10-31T00:00:00Z', '2026-11-01T00:00:00Z'),
             ('v_l33_2', 's_l33', 2, 'published', '1.0', '2026-11-01T00:00:00Z', NULL);
      INSERT INTO public_links (id, survey_id, version_id, token_hash, label, status, expires_at, created_at)
      VALUES ('pl_l33_old', 's_l33', 'v_l33_1', 'hash_old', 'Umum lama', 'active', NULL, '2026-10-31T00:00:00Z'),
             ('pl_l33_new', 's_l33', 'v_l33_2', 'hash_new', 'Umum baru', 'active', NULL, '2026-11-01T00:00:00Z');
    `);
  } finally {
    await client.end();
  }

  assert.deepEqual(await migrate(), VERSIONS.slice(VERSIONS.indexOf('033_single_public_link_per_survey.sql')));
  assert.equal(await indexExists('ux_public_links_one_active_survey'), true);
  const verify = new Client({ connectionString: databaseUrl });
  await verify.connect();
  try {
    const rows = await verify.query<{ id: string; status: string; closed_reason: string | null }>(
      'SELECT id, status, closed_reason FROM public_links ORDER BY id',
    );
    assert.deepEqual(rows.rows, [
      { id: 'pl_l33_new', status: 'active', closed_reason: null },
      { id: 'pl_l33_old', status: 'closed', closed_reason: 'superseded' },
    ]);
    await assert.rejects(
      verify.query("INSERT INTO public_links (id, survey_id, version_id, token_hash, label, status, created_at) VALUES ('pl_l33_extra', 's_l33', 'v_l33_2', 'hash_extra', 'Extra', 'active', '2026-11-02T00:00:00Z')"),
      (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === '23505',
      'indeks parsial menolak tautan aktif kedua',
    );
  } finally {
    await verify.end();
  }
});

test('041: email autentikasi lama berpindah kind dan body terminal bertoken diredaksi', async () => {
  const { migrate, resetSchema } = await import('../migrate.ts');
  await resetSchema();
  await migrate({ to: '040' });
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query(`
      INSERT INTO email_outbox (id, kind, recipient_email, subject, text_body, html_body, status, created_at, updated_at)
      VALUES
        ('em_auth_sent', 'generic', 'sent@example.org', 'Verifikasi email akun Svara', 'buka token=secret-sent', '<p>token=secret-sent</p>', 'sent', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
        ('em_auth_logged', 'generic', 'logged@example.org', 'Atur ulang kata sandi Svara', 'buka token=secret-logged', '<p>token=secret-logged</p>', 'logged', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
        ('em_auth_failed', 'generic', 'failed@example.org', 'Atur ulang kata sandi Svara', 'buka token=secret-failed', '<p>token=secret-failed</p>', 'failed', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
        ('em_auth_queued', 'generic', 'queued@example.org', 'Verifikasi email akun Svara', 'buka token=secret-queued', '<p>token=secret-queued</p>', 'queued', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
        ('em_generic_sent', 'generic', 'generic@example.org', 'Pemberitahuan umum', 'token=generic-yang-boleh-tersimpan', '<p>token=generic</p>', 'sent', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')
    `);
  } finally {
    await client.end();
  }

  assert.deepEqual(await migrate(), VERSIONS.slice(VERSIONS.indexOf('041_auth_email_redaction.sql')));
  const verify = new Client({ connectionString: databaseUrl });
  await verify.connect();
  try {
    const rows = await verify.query<{ id: string; kind: string; text_body: string; html_body: string }>(
      'SELECT id, kind, text_body, html_body FROM email_outbox ORDER BY id',
    );
    const byId = new Map(rows.rows.map((row) => [row.id, row]));
    for (const id of ['em_auth_sent', 'em_auth_logged', 'em_auth_failed']) {
      assert.equal(byId.get(id)?.kind, 'auth');
      assert.equal(byId.get(id)?.text_body.includes('token='), false, `${id} tidak boleh menyimpan token setelah terminal`);
      assert.equal(byId.get(id)?.html_body.includes('token='), false);
      assert.match(byId.get(id)?.text_body ?? '', /dihapus setelah pemrosesan/);
    }
    assert.equal(byId.get('em_auth_queued')?.kind, 'auth');
    assert.ok(byId.get('em_auth_queued')?.text_body.includes('token=secret-queued'), 'antrean queued harus mempertahankan isi agar bisa dikirim');
    assert.equal(byId.get('em_generic_sent')?.kind, 'generic');
    assert.ok(byId.get('em_generic_sent')?.text_body.includes('token=generic'), 'email non-auth tidak boleh ikut diredaksi');
  } finally {
    await verify.end();
  }
});

const EMAIL_KINDS_046 = [
  'generic',
  'response_notification',
  'invitation',
  'auth',
  'export_artifact',
  'account_deletion',
  'data_request_outcome',
  'data_request_rejected',
];

test('046: constraint kind email_outbox memuat gabungan 8 jenis, aman di atas baris artifact/hapus akun, dan idempoten', async () => {
  const { migrate, migrationFiles, resetSchema } = await import('../migrate.ts');
  await resetSchema();
  assert.equal((await migrate({ to: '045' })).at(-1), '045_password_change_required.sql');
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    // Bentuk produksi pasca-044: antrean sudah memuat email artifact ekspor dan konfirmasi hapus akun.
    await client.query(`
      INSERT INTO email_outbox (id, kind, recipient_email, subject, text_body, html_body, status, created_at, updated_at, export_artifact_id, account_deletion_request_id)
      VALUES
        ('em_046_artifact', 'export_artifact', 'artifact@example.org', 'Ekspor CSV siap diunduh', 'unduh', '<p>unduh</p>', 'sent', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', 'ea_046', NULL),
        ('em_046_deletion', 'account_deletion', 'hapus@example.org', 'Konfirmasi hapus akun', 'konfirmasi', '<p>konfirmasi</p>', 'queued', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', NULL, 'adr_046')
    `);
  } finally {
    await client.end();
  }

  assert.deepEqual(await migrate({ to: '046' }), ['046_email_outbox_data_request_outcome.sql'], '046 terpasang di atas baris jenis 044');
  const file046 = migrationFiles().find((file) => file.version === '046_email_outbox_data_request_outcome.sql');
  assert.ok(file046);
  const verify = new Client({ connectionString: databaseUrl });
  await verify.connect();
  try {
    // Basis data yang sudah memasang constraint gabungan lewat berkas bernama lain menjalankan 046 sebagai
    // migrasi baru: berkas yang sama dijalankan dua kali berturut-turut harus tetap sukses.
    await verify.query(file046.sql);
    await verify.query(file046.sql);
    const rows = await verify.query<{ id: string; kind: string }>('SELECT id, kind FROM email_outbox ORDER BY id');
    assert.deepEqual(rows.rows, [
      { id: 'em_046_artifact', kind: 'export_artifact' },
      { id: 'em_046_deletion', kind: 'account_deletion' },
    ]);
    const constraints = await verify.query<{ c: number }>(
      "SELECT COUNT(*)::int AS c FROM pg_constraint WHERE conrelid = 'email_outbox'::regclass AND conname = 'email_outbox_kind_known'",
    );
    assert.equal(constraints.rows[0]?.c, 1, 'constraint tidak berlipat');
    for (const kind of EMAIL_KINDS_046) {
      await verify.query(
        `INSERT INTO email_outbox (id, kind, recipient_email, subject, text_body, html_body, status, created_at, updated_at)
         VALUES ($1, $2, 'kind@example.org', 'Uji jenis', 'isi', '<p>isi</p>', 'logged', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')`,
        [`em_046_kind_${kind}`, kind],
      );
    }
    await assert.rejects(
      verify.query(
        "INSERT INTO email_outbox (id, kind, recipient_email, subject, text_body, html_body, status, created_at, updated_at) VALUES ('em_046_unknown', 'jenis_asing', 'x@example.org', 'Uji', 'isi', '<p>isi</p>', 'logged', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')",
      ),
      (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === '23514',
      'jenis di luar gabungan tetap ditolak',
    );
  } finally {
    await verify.end();
  }
  assert.equal((await appliedVersions()).at(-1), '046_email_outbox_data_request_outcome.sql');
});

test('053 menyisakan satu draf berisi suntingan server, menyatukan gambarnya, dan menolak draf kedua', async () => {
  const { migrate, resetSchema } = await import('../migrate.ts');
  await resetSchema();
  await migrate({ to: '052' });
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const stamp = '2026-01-01T00:00:00Z';
    await client.query("INSERT INTO accounts (id, email, display_name, role, status, created_at) VALUES ('u_ganda', 'ganda@example.test', 'Ganda', 'creator', 'active', $1)", [stamp]);
    await client.query("INSERT INTO profiles (id, organization_name, organization_type, policy_url, terms_url, notice_version, synthetic_placeholder) VALUES ('p_ganda', 'Org', 'yayasan', '/privacy', '/terms', '1.0', 0)");
    await client.query("INSERT INTO surveys (id, owner_id, profile_id, title, purpose, object_label, instructions, status, created_at, updated_at, current_version_id) VALUES ('s_ganda', 'u_ganda', 'p_ganda', 'Ganda', '', '', '', 'published', $1, $1, 'd4'), ('s_biasa', 'u_ganda', 'p_ganda', 'Biasa', '', '', '', 'draft', $1, $1, 'b1')", [stamp]);
    const version = (id: string, surveyId: string, number: number, status: string, publishedAt: string | null = null) => client.query(
      "INSERT INTO survey_versions (id, survey_id, number, status, notice_version, published_at) VALUES ($1, $2, $3, $4, '1.0', $5)", [id, surveyId, number, status, publishedAt],
    );
    await version('g1', 's_ganda', 1, 'published', stamp);
    await version('d2', 's_ganda', 2, 'draft');
    await version('d3', 's_ganda', 3, 'draft');
    await version('d4', 's_ganda', 4, 'draft');
    await version('b1', 's_biasa', 1, 'draft');
    for (const code of ['Q01', 'Q02']) {
      await client.query("INSERT INTO questions (id, version_id, code, ord, type, required, section, section_key, label) VALUES ($1, 'd2', $2, 1, 'short_text', 0, 'Bagian', 'sec', $2)", [`q_${code}`, code]);
    }
    const image = (id: string, versionId: string, ownerKey: string) => client.query(
      `INSERT INTO survey_images (id, survey_id, version_id, owner_type, owner_key, storage_key, mime_type, size_bytes, width, height, sha256, created_at, updated_at)
       VALUES ($1, 's_ganda', $2, 'question', $3, $1, 'image/png', 1, 1, 1, 'x', $4, $4)`, [id, versionId, ownerKey, stamp],
    );
    await image('milik_d2', 'd2', 'Q01');
    await image('kalah', 'd3', 'Q01');
    await image('hanya_d3', 'd3', 'Q02');
    await image('tanpa_soal', 'd4', 'Q09');

    assert.deepEqual(await migrate({ to: '053' }), ['053_single_survey_draft.sql']);
    const versions = await client.query<{ id: string; number: number; status: string; ditutup: boolean }>('SELECT id, number, status, closed_at IS NOT NULL AS ditutup FROM survey_versions ORDER BY survey_id, number');
    assert.deepEqual(versions.rows, [
      { id: 'b1', number: 1, status: 'draft', ditutup: false },
      { id: 'g1', number: 1, status: 'published', ditutup: false },
      { id: 'd3', number: 2, status: 'closed', ditutup: true },
      { id: 'd4', number: 3, status: 'closed', ditutup: true },
      { id: 'd2', number: 4, status: 'draft', ditutup: false },
    ]);
    const images = await client.query("SELECT owner_key, storage_key FROM survey_images WHERE version_id = 'd2' ORDER BY owner_key");
    assert.deepEqual(images.rows, [{ owner_key: 'Q01', storage_key: 'milik_d2' }, { owner_key: 'Q02', storage_key: 'hanya_d3' }]);
    const current = await client.query('SELECT id, current_version_id FROM surveys ORDER BY id');
    assert.deepEqual(current.rows, [{ id: 's_biasa', current_version_id: 'b1' }, { id: 's_ganda', current_version_id: 'd2' }]);
    await assert.rejects(version('d5', 's_ganda', 5, 'draft'), { code: '23505' });
  } finally {
    await client.end();
  }
});

test('054 menyimpan batas izin akses dalam UTC', async () => {
  const { migrate, resetSchema } = await import('../migrate.ts');
  await resetSchema();
  await migrate({ to: '053' });
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const expiries: Array<[string, string | null, string | null]> = [
      ['g1', '2026-12-31T23:59:59+07:00', '2026-12-31T16:59:59.000Z'],
      ['g2', '2026-12-31T10:00:00Z', '2026-12-31T10:00:00.000Z'],
      ['g3', '2026-12-31T10:00:00.250Z', '2026-12-31T10:00:00.250Z'],
      ['g4', null, null],
    ];
    for (const [id, expiresAt] of expiries) {
      await client.query("INSERT INTO accounts (id, email, display_name, role, status) VALUES ($1, $2, 'Uji', 'creator', 'active')", [`u_${id}`, `${id}@contoh.test`]);
      await client.query('INSERT INTO access_grants (id, account_id, survey_id, expires_at) VALUES ($1, $2, NULL, $3)', [id, `u_${id}`, expiresAt]);
    }
    assert.deepEqual(await migrate({ to: '054' }), ['054_access_grant_expiry_utc.sql']);
    const stored = await client.query('SELECT id, expires_at FROM access_grants ORDER BY id');
    assert.deepEqual(stored.rows, expiries.map(([id, , expected]) => ({ id, expires_at: expected })));
  } finally {
    await client.end();
  }
});

test('055 mematikan undangan belum terpakai pada survei yang sudah diarsipkan', async () => {
  const { migrate, resetSchema } = await import('../migrate.ts');
  await resetSchema();
  await migrate({ to: '054' });
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query("INSERT INTO accounts (id, email, display_name, role, status) VALUES ('u1', 'u1@contoh.test', 'Uji', 'creator', 'active')");
    await client.query("INSERT INTO profiles (id, organization_name, organization_type, policy_url, terms_url, notice_version, synthetic_placeholder) VALUES ('p1', 'Org', 'yayasan', '/privacy', '/terms', '1.0', 0)");
    for (const [survey, status] of [['s_arsip', 'archived'], ['s_tutup', 'closed']]) {
      await client.query(`INSERT INTO surveys (id, owner_id, profile_id, title, purpose, object_label, instructions, status, created_at, updated_at)
        VALUES ($1, 'u1', 'p1', 'Uji', '', '', '', $2, '2026-11-01T00:00:00.000Z', '2026-11-20T00:00:00.000Z')`, [survey, status]);
      await client.query(`INSERT INTO survey_versions (id, survey_id, number, status, notice_version) VALUES ($1, $2, 1, 'closed', 'n1')`, [`v_${survey}`, survey]);
      for (const [name, invitationStatus, usedAt] of [['baru', 'active', null], ['pakai', 'used', '2026-11-10T00:00:00.000Z'], ['cabut', 'revoked', null]]) {
        const id = `${survey}_${name}`;
        await client.query('INSERT INTO assignments (id, survey_id, version_id, label, participant_ref) VALUES ($1, $2, $3, $1, $1)', [id, survey, `v_${survey}`]);
        await client.query(`INSERT INTO invitations (id, assignment_id, survey_id, version_id, code, token_hash, token_ciphertext, status, used_at, created_at)
          VALUES ($1, $1, $2, $3, $1, $1, 'rahasia', $4, $5, '2026-11-02T00:00:00.000Z')`, [id, survey, `v_${survey}`, invitationStatus, usedAt]);
      }
    }
    assert.deepEqual(await migrate({ to: '055' }), ['055_archived_invitations.sql']);
    const stored = await client.query('SELECT id, status, revoked_at, revoked_reason, token_ciphertext FROM invitations ORDER BY id');
    const untouched = (id: string, status: string) => ({ id, status, revoked_at: null, revoked_reason: null, token_ciphertext: 'rahasia' });
    assert.deepEqual(stored.rows, [
      { id: 's_arsip_baru', status: 'revoked', revoked_at: '2026-11-20T00:00:00.000Z', revoked_reason: 'survey_archived', token_ciphertext: null },
      untouched('s_arsip_cabut', 'revoked'),
      untouched('s_arsip_pakai', 'used'),
      untouched('s_tutup_baru', 'active'),
      untouched('s_tutup_cabut', 'revoked'),
      untouched('s_tutup_pakai', 'used'),
    ]);
  } finally {
    await client.end();
  }
});
