import type { Question, QuestionOption, Response } from './types';
import { optionsFor } from './fixtures/surveys';

export interface OptionFrequency {
  option: QuestionOption;
  count: number;
}

export interface QuestionSummary {
  question: Question;
  total: number;
  answered: number;
  skipped: number;
  frequencies: OptionFrequency[];
  freeTextCount: number;
}

export interface VersionSummary {
  versionId: string;
  totalResponses: number;
  questions: QuestionSummary[];
}

/** Menghitung agregat dari respons final, bukan angka hardcode (PRD §7). */
export function computeSummary(
  versionId: string,
  questions: Question[],
  responses: Response[],
): VersionSummary {
  const finalResponses = responses.filter((r) => r.version_id === versionId);
  const total = finalResponses.length;

  const questionSummaries: QuestionSummary[] = questions.map((q) => {
    if (q.type === 'short_text') {
      const values = finalResponses.map((r) => r.answers.find((a) => a.question_code === q.code));
      const freeTextCount = values.filter((a) => a && a.text !== null && a.text !== '').length;
      const answered = values.filter((a) => a && !a.skipped && a.text !== null && a.text !== '').length;
      return {
        question: q,
        total,
        answered,
        skipped: total - answered,
        frequencies: [],
        freeTextCount,
      };
    }

    const qOptions = optionsFor(q.id);
    const values = finalResponses.map((r) => r.answers.find((a) => a.question_code === q.code));
    const answered = values.filter((a) => a && !a.skipped && a.value !== null).length;
    const frequencies: OptionFrequency[] = qOptions.map((option) => ({
      option,
      count: values.filter((a) => a && !a.skipped && a.value === option.value).length,
    }));

    return {
      question: q,
      total,
      answered,
      skipped: total - answered,
      frequencies,
      freeTextCount: 0,
    };
  });

  return { versionId, totalResponses: total, questions: questionSummaries };
}

/** Persentase memakai jumlah yang menjawab item; penyebut nol tidak dibagi. */
export function percentage(count: number, answered: number): string {
  if (answered === 0) return 'Belum ada jawaban';
  return `${Math.round((count / answered) * 100)}%`;
}

const COUNT = new Intl.NumberFormat('id-ID');
/** Jumlah yang dibaca pengguna memakai pemisah ribuan Indonesia: 1.257. */
export function formatCount(count: number): string {
  return COUNT.format(count);
}

const WIB = new Intl.DateTimeFormat('id-ID', {
  dateStyle: 'long',
  timeStyle: 'short',
  timeZone: 'Asia/Jakarta',
});

/** Waktu server UTC ditampilkan WIB (PRD §5.1). */
export function formatWIB(iso: string): string {
  return `${WIB.format(new Date(iso))} WIB`;
}

const WIB_DATE = new Intl.DateTimeFormat('id-ID', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Jakarta',
});

const WIB_TIME = new Intl.DateTimeFormat('id-ID', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'Asia/Jakarta',
});

/**
 * Tanggal dan jam WIB dipisah agar tabel audit dapat menumpuk keduanya tanpa kolom melebar,
 * sekaligus tetap menyebut satuan WIB pada baris jam.
 */
export function formatWIBDate(iso: string): string {
  return WIB_DATE.format(new Date(iso));
}

export function formatWIBTime(iso: string): string {
  return `${WIB_TIME.format(new Date(iso))} WIB`;
}

const LONG_DATE_UTC = new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeZone: 'UTC' });
const LONG_DATE_WIB = new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeZone: 'Asia/Jakarta' });
/** Server menormalkan tanggal saja (`YYYY-MM-DD`) menjadi 23.59.59 WIB; baris lama masih 23:59:59 UTC. */
const END_OF_DAY_WIB = /T16:59:59(?:\.\d{1,3})?Z$/;
const END_OF_DAY_UTC = /T23:59:59(?:\.\d{1,3})?Z$/;

/**
 * Batas waktu undangan dan token integrasi yang diisi sebagai tanggal saja ditampilkan sebagai tanggal
 * pilihan pengguna, termasuk baris lama yang dalam WIB jatuh di pagi hari berikutnya. Nilai berwaktu
 * eksplisit tetap ditampilkan lengkap dalam WIB.
 */
export function formatDeadline(iso: string): string {
  if (END_OF_DAY_WIB.test(iso)) return `${LONG_DATE_WIB.format(new Date(iso))} (akhir hari)`;
  if (END_OF_DAY_UTC.test(iso)) return `${LONG_DATE_UTC.format(new Date(iso))} (akhir hari)`;
  return formatWIB(iso);
}

/** true bila batas waktu berasal dari pilihan tanggal saja. */
export function deadlineIsEndOfDay(iso: string): boolean {
  return END_OF_DAY_WIB.test(iso) || END_OF_DAY_UTC.test(iso);
}

const MEGABYTES = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
/** Ukuran berkas untuk unggahan bukti pendukung; server menolak di atas 5 MB. */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${MEGABYTES.format(bytes / (1024 * 1024))} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Tanggal berlaku pemberitahuan berupa `YYYY-MM-DD`; nilai lain dari penyelenggara tampil apa adanya. */
export function formatPlainDate(value: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) ? LONG_DATE_UTC.format(new Date(value)) : value;
}

export function formatDate(iso: string): string {
  return new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeZone: 'Asia/Jakarta' }).format(new Date(iso));
}
