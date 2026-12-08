/**
 * Scheduler harian UTC untuk job retensi. Berjalan sebagai container terpisah yang memakai image API;
 * kegagalan satu run dicatat dan tidak menghentikan jadwal berikutnya.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { closePool } from '../db.ts';
import { nextRetentionDelayMs, retentionUtcHour } from '../retention-schedule.ts';
import { logRetentionSummary, runRetentionJobs } from './run-retention.ts';

const HEARTBEAT_FILE = process.env.RETENTION_HEARTBEAT_FILE?.trim() || '/tmp/svara-retention-scheduler-alive';
const HEARTBEAT_INTERVAL_MS = 60_000;

function touchHeartbeat(): void {
  mkdirSync(dirname(HEARTBEAT_FILE), { recursive: true });
  writeFileSync(HEARTBEAT_FILE, `${new Date().toISOString()}\n`, 'utf8');
}

const hour = retentionUtcHour();
let stopped = false;
let runTimer: NodeJS.Timeout | undefined;
let running = false;

function scheduleNextRun(): void {
  if (stopped) return;
  const delay = nextRetentionDelayMs(new Date(), hour);
  console.log(`[retensi] run berikutnya dalam ${Math.ceil(delay / 60_000)} menit (jam ${hour} UTC).`);
  runTimer = setTimeout(() => {
    void executeRun();
  }, delay);
}

async function executeRun(): Promise<void> {
  if (stopped || running) {
    scheduleNextRun();
    return;
  }
  running = true;
  touchHeartbeat();
  console.log('[retensi] job retensi dimulai.');
  try {
    logRetentionSummary(await runRetentionJobs());
    console.log('[retensi] job retensi selesai.');
  } catch (error) {
    console.error('[retensi] job retensi gagal', error instanceof Error ? error.message : error);
  } finally {
    running = false;
    scheduleNextRun();
  }
}

touchHeartbeat();
const heartbeat = setInterval(() => {
  try {
    touchHeartbeat();
  } catch (error) {
    console.error('[retensi] gagal menulis heartbeat', error instanceof Error ? error.message : error);
  }
}, HEARTBEAT_INTERVAL_MS);

if ((process.env.RETENTION_RUN_ON_START ?? '').trim() === '1') {
  console.log('[retensi] RETENTION_RUN_ON_START=1: menjalankan job segera untuk verifikasi.');
  void executeRun();
} else {
  scheduleNextRun();
}

async function shutdown(signal: string): Promise<void> {
  if (stopped) return;
  stopped = true;
  console.log(`[retensi] ${signal} diterima; scheduler berhenti.`);
  if (runTimer) clearTimeout(runTimer);
  clearInterval(heartbeat);
  if (running) console.log('[retensi] menunggu job yang sedang berjalan selesai.');
  while (running) {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  await closePool().catch((error) => console.error('[retensi] gagal menutup pool', error));
  process.exit(0);
}

process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));
