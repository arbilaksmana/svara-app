import { Client } from 'pg';

// test-db harus bisa menjadi impor pertama tanpa bergantung pada modul server yang kebetulan
// memuat `.env`. Simpan nilai shell seperti di db.ts: loadEnvFile menimpa variabel yang sudah ada.
const sebelumEnvFile = { ...process.env };
try {
  process.loadEnvFile('.env');
  for (const [key, value] of Object.entries(sebelumEnvFile)) {
    if (value !== undefined) process.env[key] = value;
  }
} catch {
  // Tanpa .env, TEST_DATABASE_URL/DATABASE_URL wajib datang dari shell.
}

// SEED_PASSWORD adalah pengecualian sengaja dari prioritas shell/.env di atas: sandi seed harus
// selalu default tes agar fixture deterministik. Bila variabel lokal berbeda dibiarkan hidup,
// seed memakai sandi itu sedangkan tes login masih memakai 'SvaraDemo123!' sehingga gagal 401 massal.
process.env.SEED_PASSWORD = 'SvaraDemo123!';

/**
 * Basis data uji wajib terpisah. `TEST_DATABASE_URL` menang atas DATABASE_URL,
 * dan nama basis data harus memuat "test" agar reset schema tidak menyentuh data nyata.
 */
const configuredUrl = process.env.TEST_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();
if (!configuredUrl) {
  throw new Error('TEST_DATABASE_URL (atau DATABASE_URL) wajib menunjuk basis data uji Postgres.');
}
const url: string = configuredUrl;
if (!process.env.TEST_DATABASE_URL && !/test/i.test(new URL(url).pathname)) {
  throw new Error('Basis data uji wajib diberi nama yang memuat "test", atau set TEST_DATABASE_URL.');
}
process.env.DATABASE_URL = url;

export const databaseUrl = url;

function expectedDatabaseName(): string {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
}

/**
 * Pagar terakhir sebelum reset destruktif: walau urutan impor test keliru dan pool keburu
 * terinisialisasi ke DATABASE_URL dev, query read-only ini membuat reset gagal keras alih-alih
 * menyentuh database non-test. Nama basis data uji memang diwajibkan memuat "test" di atas.
 */
async function assertPoolTargetsTestDatabase(): Promise<void> {
  const { pool } = await import('../db.ts');
  const result = await pool.query<{ current_database: string }>('SELECT current_database()');
  const actual = result.rows[0]?.current_database;
  const expected = expectedDatabaseName();
  if (actual !== expected) {
    throw new Error(
      `Reset basis data uji ditolak: pool mengarah ke "${actual}", bukan "${expected}". ` +
        'Pastikan ./test-db.ts diimpor sebelum modul server mana pun.',
    );
  }
}


/**
 * Mutex antar file test yang memakai schema sama. `tsx --test` menjalankan file secara konkuren;
 * kunci advisory membuat file DB menunggu giliran alih-alih saling me-reset schema di tengah jalan.
 * Pemakaian tetap sequential secara efektif karena lock dilepas di hook after file.
 */
export async function lockTestDatabase(): Promise<() => Promise<void>> {
  const client = new Client({ connectionString: url });
  await client.connect();
  await client.query('SELECT pg_advisory_lock($1)', [741_251]);
  return async () => {
    try {
      await client.query('SELECT pg_advisory_unlock($1)', [741_251]);
    } finally {
      await client.end();
    }
  };
}

export async function resetTestDatabase(): Promise<void> {
  await assertPoolTargetsTestDatabase();
  const { resetSchema, migrate } = await import('../migrate.ts');
  await resetSchema();
  await migrate();
}

export async function closeTestDatabase(): Promise<void> {
  const { closePool } = await import('../db.ts');
  await closePool();
}

/**
 * Sama seperti `resetTestDatabase`, tetapi `search_path` sesi pengujian tetap menunjuk skema yang baru
 * dibuat. `resetSchema` mengganti schema `public`, jadi path berbasis OID di sesi lama menjadi tidak sah
 * ("no schema has been selected") bagi pengujian yang memakai jaring koneksi bersama, bukan request server.
 */
export async function resetAndAttachTestDatabase(): Promise<void> {
  await assertPoolTargetsTestDatabase();
  const { resetSchema, migrate } = await import('../migrate.ts');
  await resetSchema();
  await migrate();
  const { pool } = await import('../db.ts');
  await pool.query("SELECT set_config('search_path', 'public', false)");
}

async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export async function accountCount(): Promise<number> {
  return withClient(async (client) => {
    const result = await client.query<{ count: number }>('SELECT COUNT(*)::int AS count FROM accounts');
    return result.rows[0]?.count ?? 0;
  });
}

export async function tableCount(): Promise<number> {
  return withClient(async (client) => {
    const result = await client.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM information_schema.tables WHERE table_schema = 'public' AND table_name <> 'schema_migrations'",
    );
    return result.rows[0]?.count ?? 0;
  });
}

export async function indexExists(name: string): Promise<boolean> {
  return withClient(async (client) => {
    const result = await client.query('SELECT 1 FROM pg_indexes WHERE schemaname = $1 AND indexname = $2', ['public', name]);
    return result.rowCount === 1;
  });
}
