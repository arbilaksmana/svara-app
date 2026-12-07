import { all, get } from './db.ts';

export interface SummaryOption {
  option_id: string;
  label: string;
  value: number | null;
  count: number;
  /** true untuk opsi yang hanya ada pada versi lama. */
  legacy?: boolean;
}

export interface SummaryItem {
  question_id: string;
  code: string;
  section: string;
  label: string;
  type: 'likert' | 'short_text' | 'single_choice';
  required: boolean;
  answered: number;
  skipped: number;
  total: number;
  options: SummaryOption[];
  free_text_count: number;
}

/**
 * Ringkasan versi. Keputusan owner 2026-12-06: ditampilkan tanpa ambang minimal respons, sehingga
 * `total` dan `items` selalu terisi; `fewer_than` dipertahankan demi kompatibilitas klien dan selalu null.
 */
export interface VersionSummary {
  version_id: string;
  survey_id: string;
  number: number;
  status: string;
  total: number | null;
  fewer_than: number | null;
  items: SummaryItem[];
}

interface QuestionRow {
  id: string;
  code: string;
  section: string;
  label: string;
  type: SummaryItem['type'];
  required: number;
}

interface OptionRow {
  id: string;
  question_id: string;
  label: string;
  value: number | null;
}

interface OptionCountRow {
  option_id: string;
  count: number;
}

interface AnsweredRow {
  question_id: string;
  with_option: number;
  with_text: number;
}

/**
 * Ringkasan satu versi dengan jumlah query tetap: hitungan opsi dan hitungan terjawab
 * diagregasi sekali per versi lalu disusun per pertanyaan, bukan dua query per pertanyaan.
 */
export async function summaryFor(versionId: string): Promise<VersionSummary> {
  const version = await get<{ id: string; survey_id: string; number: number; status: string }>(
    'SELECT id, survey_id, number, status FROM survey_versions WHERE id = ?',
    versionId,
  );
  if (!version) {
    return { version_id: versionId, survey_id: '', number: 0, status: 'unknown', total: null, fewer_than: null, items: [] };
  }
  const [totalRow, questions, options, optionCounts, answeredRows] = await Promise.all([
    get<{ count: number }>('SELECT COUNT(*) AS count FROM responses WHERE version_id = ?', versionId),
    all<QuestionRow>(
      'SELECT id, code, section, label, type, required FROM questions WHERE version_id = ? ORDER BY ord, code',
      versionId,
    ),
    all<OptionRow>(
      `SELECT o.id, o.question_id, o.label, o.value
         FROM question_options o JOIN questions q ON q.id = o.question_id
        WHERE q.version_id = ?
        ORDER BY o.question_id, o.ord, o.id`,
      versionId,
    ),
    all<OptionCountRow>(
      `SELECT a.option_id, COUNT(*) AS count
         FROM answers a JOIN responses r ON r.id = a.response_id
        WHERE r.version_id = ? AND a.skipped = 0 AND a.option_id IS NOT NULL
        GROUP BY a.option_id`,
      versionId,
    ),
    all<AnsweredRow>(
      `SELECT a.question_id,
              COUNT(*) FILTER (WHERE a.option_id IS NOT NULL) AS with_option,
              COUNT(*) FILTER (WHERE a.text IS NOT NULL AND TRIM(a.text) <> '') AS with_text
         FROM answers a JOIN responses r ON r.id = a.response_id
        WHERE r.version_id = ? AND a.skipped = 0
        GROUP BY a.question_id`,
      versionId,
    ),
  ]);
  const total = totalRow?.count ?? 0;
  const countByOption = new Map(optionCounts.map((row) => [row.option_id, Number(row.count)]));
  const answeredByQuestion = new Map(answeredRows.map((row) => [row.question_id, row]));
  const optionsByQuestion = new Map<string, SummaryOption[]>();
  for (const option of options) {
    const list = optionsByQuestion.get(option.question_id) ?? [];
    const fallbackLabel = String(option.value ?? list.length + 1);
    list.push({ option_id: option.id, label: option.label.trim() || fallbackLabel, value: option.value, count: countByOption.get(option.id) ?? 0 });
    optionsByQuestion.set(option.question_id, list);
  }
  const items = questions.map((question): SummaryItem => {
    const row = answeredByQuestion.get(question.id);
    const answered = Number((question.type === 'short_text' ? row?.with_text : row?.with_option) ?? 0);
    return {
      question_id: question.id,
      code: question.code,
      section: question.section,
      label: question.label,
      type: question.type,
      required: question.required === 1,
      answered,
      skipped: Math.max(0, total - answered),
      total,
      options: optionsByQuestion.get(question.id) ?? [],
      free_text_count: question.type === 'short_text' ? answered : 0,
    };
  });
  return {
    version_id: version.id,
    survey_id: version.survey_id,
    number: version.number,
    status: version.status,
    total,
    fewer_than: null,
    items,
  };
}

export interface CombinedSummaryItem extends SummaryItem {
  present_in: number[];
  changed: boolean;
  /** Waktu terbit versi pertama yang mengubah instrumen untuk kode ini. */
  changed_at: string | null;
}

export interface AllVersionsSummary {
  scope: 'all';
  survey_id: string;
  total: number;
  versions: Array<{ version_id: string; number: number; status: string; total: number | null }>;
  items: CombinedSummaryItem[];
}

interface VersionRowLite {
  id: string;
  survey_id: string;
  number: number;
  status: string;
  published_at: string | null;
}

function optionSignature(options: SummaryOption[]): string {
  return JSON.stringify(options.map((option, index) => [option.label, option.value ?? index + 1]));
}

/** Ringkasan gabungan seluruh versi yang pernah terbit, dengan metadata dari versi terbaru pemilik kode. */
export async function summaryForAllVersions(surveyId: string): Promise<AllVersionsSummary> {
  const versions = await all<VersionRowLite>(
    `SELECT id, survey_id, number, status, published_at FROM survey_versions
      WHERE survey_id = ? AND published_at IS NOT NULL ORDER BY number`,
    surveyId,
  );
  const summaries = await Promise.all(versions.map((version) => summaryFor(version.id)));
  const entries = new Map<string, Array<{ summary: VersionSummary; item: SummaryItem; published_at: string | null }>>();
  for (const [index, summary] of summaries.entries()) {
    for (const item of summary.items) {
      const list = entries.get(item.code) ?? [];
      list.push({ summary, item, published_at: versions[index]?.published_at ?? null });
      entries.set(item.code, list);
    }
  }
  const orderedCodes: string[] = [];
  for (const summary of [...summaries].reverse()) {
    for (const item of summary.items) {
      if (!orderedCodes.includes(item.code)) orderedCodes.push(item.code);
    }
  }
  const signatureOf = (item: SummaryItem) => JSON.stringify([item.label, item.type, optionSignature(item.options)]);
  const optionKey = (item: SummaryItem, option: SummaryOption, index: number) =>
    item.type === 'likert' ? `value:${option.value ?? index + 1}` : `label:${option.label.trim().toLowerCase()}`;
  const items = orderedCodes.map((code): CombinedSummaryItem => {
    const occurrences = entries.get(code) ?? [];
    const latest = occurrences[occurrences.length - 1]!.item;
    const signatures = occurrences.map(({ item }) => signatureOf(item));
    const changed = new Set(signatures).size > 1;
    let changedAt: string | null = null;
    for (let index = 1; index < occurrences.length; index += 1) {
      if (signatures[index] !== signatures[index - 1]) {
        changedAt = occurrences[index]!.published_at;
        break;
      }
    }
    const answered = occurrences.reduce((sum, occurrence) => sum + occurrence.item.answered, 0);
    const skipped = occurrences.reduce((sum, occurrence) => sum + occurrence.item.skipped, 0);
    const total = occurrences.reduce((sum, occurrence) => sum + occurrence.item.total, 0);
    const counts = new Map<string, number>();
    const historical = new Map<string, SummaryOption>();
    for (const occurrence of occurrences) {
      occurrence.item.options.forEach((option, index) => {
        const key = optionKey(occurrence.item, option, index);
        counts.set(key, (counts.get(key) ?? 0) + option.count);
        if (!historical.has(key)) historical.set(key, option);
      });
    }
    const latestKeys = new Set(latest.options.map((option, index) => optionKey(latest, option, index)));
    const options: SummaryOption[] = latest.options.map((option, index) => ({
      ...option,
      count: counts.get(optionKey(latest, option, index)) ?? 0,
    }));
    for (const [key, option] of historical.entries()) {
      if (!latestKeys.has(key)) {
        options.push({ ...option, count: counts.get(key) ?? 0, legacy: true });
      }
    }
    return {
      ...latest,
      answered,
      skipped,
      total,
      options,
      free_text_count: occurrences.reduce((sum, occurrence) => sum + occurrence.item.free_text_count, 0),
      present_in: occurrences.map((occurrence) => occurrence.summary.number),
      changed,
      changed_at: changed ? changedAt : null,
    };
  });
  return {
    scope: 'all',
    survey_id: surveyId,
    total: summaries.reduce((sum, summary) => sum + (summary.total ?? 0), 0),
    versions: summaries.map((summary) => ({
      version_id: summary.version_id,
      number: summary.number,
      status: summary.status,
      total: summary.total,
    })),
    items,
  };
}
