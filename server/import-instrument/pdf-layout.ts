import type { TextItem } from 'pdfjs-dist/types/src/display/api';
import type { ImportBlock, ImportParagraphBlock, ImportTableRow } from './types.ts';
import { IMPORT_MAX_QUESTIONS, IMPORT_MAX_OPTIONS, importLimit } from './types.ts';

interface Segment { x: number; end: number; text: string }
interface Line { y: number; segments: Segment[] }

const nameOfNumberColumn = /^(?:no\.?|nomor|number|#)$/iu;
export const pdfQuestionHeader = /^(?:butir(?: (?:pertanyaan|pernyataan))?|indikator|pertanyaan|pernyataan|question|statement|item)$/iu;
export const pdfDirection = /^(?:arah|\+\s*\/\s*[-\u2212\u2013])$/iu;
const sectionMarker = /^[A-Z]\d*[.)]\s+\S/u;
const itemNumber = /^\d{1,3}[.)]?$/u;
const legendDefinition = /(?:^|[\s;:])(?:[A-Z]{1,5}|\d{1,2})\s*=/u;
const answerGroup = /^(?:jawaban|pilihan(?: jawaban)?|answer|response)$/iu;
const center = (part: Segment) => (part.x + part.end) / 2;
const textOf = (parts: Segment[]) => parts.map(({ text }) => text).join(' ').trim();

function positionedLines(items: TextItem[]): Line[] {
  const sorted = items.filter((item) => item.str.trim() && Number.isFinite(item.width) && item.transform.slice(4, 6).every(Number.isFinite))
    .sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4]);
  const lines: Line[] = [];
  for (const item of sorted) {
    const [, , , , x, y] = item.transform;
    let line = lines.at(-1);
    if (!line || line.y - y > 2.5) {
      line = { y, segments: [] };
      lines.push(line);
    }
    line.segments.push({ x, end: x + item.width, text: item.str });
  }
  for (const line of lines) {
    const words: Segment[] = [];
    for (const part of line.segments.sort((a, b) => a.x - b.x)) {
      const last = words.at(-1);
      const gap = last ? part.x - last.end : Infinity;
      if (last && gap < 4) {
        last.text += `${gap > 0.5 && !/\s$/u.test(last.text) && !/^\s/u.test(part.text) ? ' ' : ''}${part.text}`;
        last.end = Math.max(last.end, part.end);
      } else words.push(part);
    }
    line.segments = words.map((part) => ({ ...part, text: part.text.trim() }));
  }
  return lines;
}

function matrixHeader(lines: Line[], index: number) {
  const segments = lines[index]?.segments ?? [];
  const question = segments.find(({ text }) => pdfQuestionHeader.test(text));
  if (!question) return;
  const left = segments.filter(({ x }) => x < question.x);
  const number = left.find(({ text }) => nameOfNumberColumn.test(text));
  const aspect = left.find(({ text }) => /^(?:aspek|aspect)$/iu.test(text));
  if (left.some((part) => part !== number && part !== aspect)) return;
  const right = segments.filter(({ x }) => x > question.x);
  const previous = lines[index - 1];
  const staggeredGroup = Boolean(number && !right.length && previous?.segments.length === 1 &&
    previous.y - lines[index].y <= 16 && previous.segments[0].x > question.end && answerGroup.test(previous.segments[0].text));
  const grouped = staggeredGroup || right.length === 1 && answerGroup.test(right[0].text);
  const subheader = grouped && lines[index + 1] && lines[index].y - lines[index + 1].y <= 26
    ? lines[index + 1].segments : [];
  if (grouped && subheader.some(({ x }) => x <= question.x + 18)) return;
  if (staggeredGroup && (!subheader.length || center(previous.segments[0]) < subheader[0].x ||
    center(previous.segments[0]) > subheader[subheader.length - 1].end)) return;
  const answers = grouped ? subheader : right;
  const choiceCount = answers.filter(({ text }) => !pdfDirection.test(text)).length;
  if (choiceCount < 2 || answers.length > choiceCount + 1) return;
  if (choiceCount > IMPORT_MAX_OPTIONS) throw importLimit();
  return { columns: [...left, question, ...answers], question, number, aspect, staggeredGroup, firstRow: index + (grouped ? 2 : 1) };
}

function readMatrix(lines: Line[], start: number, header: NonNullable<ReturnType<typeof matrixHeader>>) {
  const { columns, question, number, aspect, staggeredGroup, firstRow } = header;
  const questionColumn = columns.indexOf(question);
  const right = columns.slice(questionColumn + 1);
  const firstAnswer = center(right[0]);
  const answerEdge = firstAnswer - (center(right[1]) - firstAnswer) / 2;
  const leftEdge = number ? number.end + 4 : question.x - 8;
  // Centered headers do not identify where body text starts. Estimate the right
  // edge of the aspect cell by reflecting its left edge around its header center.
  const questionEdge = aspect ? center(aspect) * 2 - leftEdge - 7 : leftEdge;
  const cell = (text: string, column: number) => ({ text, column, colSpan: 1, rowSpan: 1, verticalMerge: null });
  const rows: ImportTableRow[] = [{ index: start + 1, cells: columns.map(({ text }, i) => cell(text, i)) }];
  const numberColumn = number ? columns.indexOf(number) : -1;
  const aspectColumn = aspect ? columns.indexOf(aspect) : -1;
  let questionCount = 0;
  let labelX: number | undefined;
  let end = firstRow;
  for (; end < lines.length; end++) {
    const line = lines[end];
    if (lines[end - 1].y - line.y > 34 || matrixHeader(lines, end)) break;
    const text = textOf(line.segments);
    if (number && line.segments[0].x < leftEdge && sectionMarker.test(text)) {
      if (!line.segments.every((part) => part.end < answerEdge) || matrixHeader(lines, end + 1)) break;
      rows.push({ index: end + 1, cells: [], section: text });
      labelX = undefined;
      continue;
    }
    const marker = number && line.segments.find((part) => itemNumber.test(part.text) &&
      (Math.abs(center(part) - center(number)) <= 9 || staggeredGroup && part === line.segments[0] && part.end <= leftEdge));
    const isContent = (part: Segment) => part !== marker && part.x >= leftEdge && center(part) < answerEdge;
    const label = line.segments.filter((part) => isContent(part) && part.x >= questionEdge);
    if (!label.length || (number && !marker && labelX === undefined)) break;
    const buckets: Segment[][] = columns.map(() => []);
    for (const part of line.segments) {
      if (part === marker) buckets[numberColumn].push(part);
      else if (isContent(part)) {
        buckets[aspect && part.x < questionEdge ? aspectColumn : questionColumn].push(part);
      } else if (center(part) >= answerEdge) {
        const offset = right.findIndex((candidate, offset) => offset === right.length - 1 ||
          center(part) < (center(candidate) + center(right[offset + 1])) / 2);
        buckets[questionColumn + 1 + offset].push(part);
      } else break;
    }
    if (buckets.reduce((sum, bucket) => sum + bucket.length, 0) !== line.segments.length) break;
    if (number && !marker) {
      const previous = rows.at(-1)?.cells[questionColumn];
      if (!previous || Math.abs(label[0].x - (labelX ?? Infinity)) > 8 ||
        lines[end - 1].y - line.y > 19 || buckets.some((bucket, i) => i !== questionColumn && bucket.length)) break;
      previous.text += ` ${textOf(label)}`;
    } else {
      if (++questionCount > IMPORT_MAX_QUESTIONS) throw importLimit();
      rows.push({ index: end + 1, cells: buckets.map((bucket, i) => cell(textOf(bucket), i)) });
      labelX = label[0].x;
    }
  }
  for (let tail = rows.at(-1); tail?.section; tail = rows.at(-1)) {
    end = tail.index - 1;
    rows.pop();
  }
  return rows.length > 1 ? { rows, end } : undefined;
}

function columnSplit(lines: Line[], width: number) {
  const split = width / 2;
  const number = /^\d+[.)]\s/u;
  const aligned = lines.flatMap(({ segments }, i) =>
    segments.some((part) => part.end <= split && number.test(part.text)) &&
    segments.some((part) => part.x >= split && number.test(part.text)) ? [i] : []);
  if (aligned.length < 2) return;
  const first = aligned[0];
  let end = aligned[aligned.length - 1] + 1;
  while (end < lines.length && !lines[end].segments.some((part) => part.x < split && part.end > split)
    && lines[end - 1].y - lines[end].y <= 34) end++;
  return { first, end, split };
}

function printedScale({ segments }: Line) {
  const digit = /^\d{1,2}$/u;
  const first = segments.findIndex(({ text }) => digit.test(text));
  if (first < 1) return;
  let end = first;
  while (end < segments.length && digit.test(segments[end].text)) end++;
  const marks = segments.slice(first, end);
  const origin = Number(marks[0].text);
  if (marks.length < 3 || !marks.every(({ text }, i) => Number(text) === origin + i)) return;
  const left = textOf(segments.slice(0, first));
  const right = textOf(segments.slice(end));
  if (right ? !/\p{L}/u.test(left) || !/\p{L}/u.test(right) : !/^\d+[.)]\s+\S/u.test(left)) return;
  return { left, right, marks };
}

function wrappedOpenPrompt(lines: Line[], start: number, text: string, headers: ReturnType<typeof matrixHeader>[]) {
  if (lines[start].segments.length !== 1 || !/^\d{1,3}[.)]\s+\p{L}/u.test(text) || /[.!?_:]$/u.test(text)) return;
  const parts = [text];
  const x = lines[start].segments[0].x;
  for (let i = start + 1; i < Math.min(lines.length, start + 6); i++) {
    const line = lines[i];
    if (headers[i] || line.segments.length !== 1 || Math.abs(line.segments[0].x - x) > 8 || lines[i - 1].y - line.y > 19) break;
    const next = textOf(line.segments);
    if (!/^\p{Ll}/u.test(next)) break;
    parts.push(next);
    if (/\?\s*(?:_{3,}|\.{4,})$/u.test(next)) return { text: parts.join(' '), end: i };
    if (/[.!?_:]$/u.test(next)) break;
  }
}

export function pdfPageBlocks(items: TextItem[], width: number, page: number, blocks: ImportBlock[]): void {
  const lines = positionedLines(items);
  const paragraph = (text: string, row: number, fields: Pick<ImportParagraphBlock, 'headingLevel' | 'pdfScale'> = {}) => {
    blocks.push({ index: blocks.length, kind: 'paragraph', text, location: { page, row }, ...fields });
  };
  if (!lines.length) {
    blocks.push({ kind: 'paragraph', index: blocks.length, text: '', location: { page } });
    return;
  }
  const headers = lines.map((_, index) => matrixHeader(lines, index));
  const scales = lines.map(printedScale);
  const columns = headers.some(Boolean) ? undefined : columnSplit(lines, width);
  for (let i = 0; i < lines.length; i++) {
    if (i === columns?.first) {
      for (const right of [false, true]) {
        for (let j = columns.first; j < columns.end; j++) {
          const text = textOf(lines[j].segments.filter((part) => (part.x >= columns.split) === right));
          if (text) paragraph(text, j + 1);
        }
      }
      i = columns.end - 1;
      continue;
    }
    const tableStart = headers[i + 1]?.staggeredGroup ? i + 1 : i;
    const header = headers[tableStart];
    const table = header && readMatrix(lines, tableStart, header);
    if (table) {
      blocks.push({ kind: 'table', index: blocks.length, location: { page, row: i + 1 }, rows: table.rows });
      i = table.end - 1;
      continue;
    }
    const line = lines[i];
    const text = textOf(line.segments);
    const next = lines[i + 1];
    const scale = scales[i];
    if (scale && (!scale.right || [scales[i - 1], scales[i + 1]].some((other) => other?.right &&
      scale.marks.length === other.marks.length && scale.marks.every((part, index) =>
        part.text === other.marks[index].text && Math.abs(part.x - other.marks[index].x) <= 4)))) {
      paragraph(scale.right ? `${scale.left} ${scale.right}` : scale.left, i + 1, {
        pdfScale: scale.marks.map(({ text }) => ({
          label: text,
          value: Number(text),
        })),
      });
      continue;
    }
    const wrapped = wrappedOpenPrompt(lines, i, text, headers);
    if (wrapped) {
      paragraph(wrapped.text, i + 1);
      i = wrapped.end;
      continue;
    }
    const followsLegend = legendDefinition.test(text) && next && !headers[i + 1] &&
      line.y - next.y <= 19 && Math.abs(line.segments[0].x - next.segments[0].x) <= 6 &&
      !/^(?:[A-Z]\d*[.)]|\d+[.)]|bagian\b)/iu.test(textOf(next.segments));
    paragraph(followsLegend ? `${text} ${textOf(next.segments)}` : text, i + 1,
      headers[i + 1] && sectionMarker.test(text) ? { headingLevel: 2 } : {});
    if (followsLegend) i++;
  }
}
