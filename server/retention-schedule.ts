/** Jadwal harian job retensi. Dipisah dari runner agar dapat diuji tanpa koneksi basis data. */

export const DEFAULT_RETENTION_UTC_HOUR = 3;
const MS_PER_DAY = 86_400_000;

/** Jam UTC 0-23; nilai tidak valid ditolak agar kesalahan deployment terlihat saat start. */
export function retentionUtcHour(raw = process.env.RETENTION_RUN_AT_UTC_HOUR): number {
  const value = raw?.trim();
  if (!value) return DEFAULT_RETENTION_UTC_HOUR;
  if (!/^\d{1,2}$/.test(value)) {
    throw new Error(`RETENTION_RUN_AT_UTC_HOUR tidak valid: "${raw}". Isi bilangan bulat 0-23.`);
  }
  const hour = Number(value);
  if (!Number.isSafeInteger(hour) || hour < 0 || hour > 23) {
    throw new Error(`RETENTION_RUN_AT_UTC_HOUR tidak valid: "${raw}". Isi bilangan bulat 0-23.`);
  }
  return hour;
}

/** Milidetik sampai jam UTC berikutnya; bila waktu hari ini sudah lewat, jadwal berpindah ke besok. */
export function nextRetentionDelayMs(now: Date, hour: number): number {
  const next = new Date(now.getTime());
  next.setUTCHours(hour, 0, 0, 0);
  if (next.getTime() <= now.getTime()) return next.getTime() + MS_PER_DAY - now.getTime();
  return next.getTime() - now.getTime();
}
