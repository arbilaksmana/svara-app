import assert from 'node:assert/strict';
import test from 'node:test';
import { nextRetentionDelayMs, retentionUtcHour } from '../retention-schedule.ts';

test('jam retensi kosong memakai default 03:00 UTC', () => {
  assert.equal(retentionUtcHour(undefined), 3);
});

test('jam retensi menerima bilangan 0-23', () => {
  assert.equal(retentionUtcHour('0'), 0);
  assert.equal(retentionUtcHour('23'), 23);
});

test('jam retensi menolak nilai di luar 0-23 dan non-bilangan', () => {
  assert.throws(() => retentionUtcHour('24'), /RETENTION_RUN_AT_UTC_HOUR/);
  assert.throws(() => retentionUtcHour('03:30'), /RETENTION_RUN_AT_UTC_HOUR/);
});

test('delay dihitung ke jam UTC hari ini bila belum lewat', () => {
  const now = new Date('2026-12-08T02:30:00.000Z');
  assert.equal(nextRetentionDelayMs(now, 3), 30 * 60_000);
});

test('delay berpindah ke hari berikutnya tepat pada atau setelah jam jadwal', () => {
  assert.equal(nextRetentionDelayMs(new Date('2026-12-08T03:00:00.000Z'), 3), 24 * 60 * 60_000);
  assert.equal(nextRetentionDelayMs(new Date('2026-12-08T03:00:00.001Z'), 3), (24 * 60 * 60_000) - 1);
});
