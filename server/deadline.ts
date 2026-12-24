/** `YYYY-MM-DD`, atau tanggal-waktu ISO-8601 yang wajib berzona (`Z`/`±hh:mm`). */
const DEADLINE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-](\d{2}):(\d{2})))?$/;

/**
 * Batas waktu dalam milidetik; tanggal tanpa jam berarti sampai akhir hari itu WIB. `null` untuk nilai
 * yang bukan tanggal nyata: Date.parse memberi NaN (tidak pernah kedaluwarsa) atau menggulirkan tanggal
 * yang tidak ada (2026-02-30 → 2 Maret, 24:00 → hari berikutnya).
 */
export function parseDeadline(raw: unknown): number | null {
  const value = typeof raw === 'string' ? raw.trim() : '';
  const match = DEADLINE.exec(value);
  if (!match) return null;
  const part = (index: number) => Number(match[index] ?? 0);
  const day = new Date(Date.UTC(part(1), part(2) - 1, part(3)));
  const real =
    day.getUTCFullYear() === part(1) && day.getUTCMonth() === part(2) - 1 && day.getUTCDate() === part(3) &&
    part(4) <= 23 && part(5) <= 59 && part(6) <= 59 && part(7) <= 23 && part(8) <= 59;
  const at = Date.parse(match[4] === undefined ? `${value}T23:59:59.000+07:00` : value);
  return real && !Number.isNaN(at) ? at : null;
}
