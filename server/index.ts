import { app } from './app.ts';
import { closePool } from './db.ts';
import { migrate } from './migrate.ts';
import { productionWithoutHttpsWarning } from './security.ts';
import { betterAuthConfigurationProblem } from './auth.ts';
import { seedDemoIfEmpty } from './seed-data.ts';
import { demoSeedEnabled, demoSeedPassword } from './seed-policy.ts';
import { placeholderSecretsProblem } from './placeholder-secrets.ts';
import { abortRunningExports } from './routes/surveys.ts';
import { shutdownForceExitMs } from './shutdown-policy.ts';
import { storageConfigurationProblem } from './storage.ts';
import { startEmailWorker, stopEmailWorker } from './email-queue.ts';
import { healthTokenWarning } from './health.ts';
import { emailDisabledWarning, publicLinkKeyProblem, sessionTtlProblem } from './runtime-config.ts';

// Larangan seed produksi dievaluasi sebelum validasi lain agar operator melihat kesalahan deployment
// yang paling berbahaya lebih dulu, termasuk pada env produksi yang belum lengkap (mis. tanpa kunci tautan).
const demoSeed = demoSeedEnabled();
const placeholderSecrets = placeholderSecretsProblem(process.env);
if (placeholderSecrets) throw new Error(placeholderSecrets);
if (demoSeed) demoSeedPassword();
const sessionTtl = sessionTtlProblem(process.env);
if (sessionTtl) throw new Error(sessionTtl);
const publicLinkKey = publicLinkKeyProblem(process.env);
if (publicLinkKey) throw new Error(publicLinkKey);
const storageProblem = storageConfigurationProblem(process.env);
if (storageProblem) throw new Error(storageProblem);
const authProblem = betterAuthConfigurationProblem(process.env);
if (authProblem) throw new Error(authProblem);
const httpsWarning = productionWithoutHttpsWarning();
if (httpsWarning) console.warn(httpsWarning);
const emailWarning = emailDisabledWarning();
if (emailWarning) console.warn(emailWarning);
const healthWarning = healthTokenWarning();
if (healthWarning) console.warn(healthWarning);
const forceExitMs = shutdownForceExitMs();
// OPS-07: kegagalan migrasi berarti start harus berhenti dengan pesan yang bisa dibaca operator,
// bukan stack trace. Penolakan karena DB berisi tabel asing / checksum berbeda sampai di sini.
try {
  await migrate();
} catch (error) {
  console.error(`[db] start dibatalkan: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

if (demoSeed) {
  const seeded = await seedDemoIfEmpty();
  console.log(seeded ? '[seed] data demo dimuat' : '[seed] data demo sudah ada');
} else {
  console.log('[seed] demo nonaktif; gunakan SEED_DEMO=1 atau bootstrap admin untuk basis data kosong');
}

// SEC-12: INTEGRATION_TOKEN/INTEGRATION_ORGANIZATION_ID/INTEGRATION_TOKEN_EXPIRES_AT warisan tidak
// lagi dibaca di sini. Kredensial integrasi diterbitkan per konsumen lewat `pnpm integration:issue`
// dan disimpan sebagai hash di integration_token_scopes.

const port = Number(process.env.PORT ?? 3001);
const host = process.env.HOST ?? '127.0.0.1';
const databaseUrl = new URL(process.env.DATABASE_URL ?? '');
const databaseLabel = `${databaseUrl.host}${databaseUrl.pathname}`;

startEmailWorker();

const server = app.listen(port, host, () => {
  console.log(`[api] Svara berjalan di http://${host}:${port}`);
  console.log(`[db] postgres ${databaseLabel}`);
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    // PERF-12: `server.close` menunggu respons yang masih mengalir; ekspor CSV yang dipotong harus
    // dibatalkan dan dicatat 'gagal' lebih dulu agar shutdown selesai di bawah batas paksa (OPS-08).
    void stopEmailWorker()
      .catch((error) => console.error('[email] gagal menghentikan worker', error))
      .then(() => abortRunningExports())
      .catch((error) => console.error('[api] gagal mencatat ekspor yang terpotong', error))
      .then(() => {
        server.close(() => {
          closePool()
            .catch((error) => console.error('[db] gagal menutup pool', error))
            .finally(() => process.exit(0));
        });
        server.closeIdleConnections();
      });
    setTimeout(() => process.exit(1), forceExitMs).unref();
  });
}
