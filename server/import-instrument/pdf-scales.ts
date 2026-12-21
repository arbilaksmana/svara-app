import type { ImportProposalOption } from './types.ts';

export interface PdfSegment { x: number; end: number; text: string }
export interface PdfLine { y: number; row: number; segments: PdfSegment[] }

export const center = (part: PdfSegment) => (part.x + part.end) / 2;
export const textOf = (parts: PdfSegment[]) => parts.map(({ text }) => text).join(' ').trim();
export const pdfItemPrefix = /^\d{1,3}\s*[.)]\s+\S/u;
export const pdfScoringField = /\b(?:total (?:skor|score)|(?:skor|score) total|column totals?|for (?:office|staff|clinician) use only|(?:diisi (?:oleh )?|untuk )(?:petugas|penilai|pemeriksa)|for scoring|scoring (?:the|instructions?|guide)|score (?:of )?\d+\s*[-\u2013]\s*\d+)\b|(?:_{3,}|\d)\s*(?:=|\+)\s*(?:_{3,}|\d)/iu;

const digit = /^\d{1,2}$/u;
export const pdfEmptyMark = /^[oO{}\u25cb\u25ef\u25a1\u2610\u25e6\u25cc\u03bf\uF000-\uF8FF]$/u;
const starter = (line: PdfLine) => pdfItemPrefix.test(textOf(line.segments))
  || line.segments.length >= 2 && digit.test(line.segments[0].text) && /\p{L}/u.test(line.segments[1].text);

function orderedMarks(parts: PdfSegment[]) {
  if (parts.length < 3 || !parts.every(({ text }) => digit.test(text))) return false;
  const start = Number(parts[0].text);
  const step = Number(parts[1].text) - start;
  return Math.abs(step) === 1 && parts.every(({ text }, i) => Number(text) === start + step * i);
}

function numericRow({ segments }: PdfLine) {
  for (let end = segments.length; end >= 3;) {
    if (!digit.test(segments[end - 1].text)) { end--; continue; }
    let first = end - 1;
    while (first > 0 && digit.test(segments[first - 1].text)) first--;
    const marks = segments.slice(first, end);
    if (orderedMarks(marks)) return { left: segments.slice(0, first), right: segments.slice(end), marks };
    end = first;
  }
}

function sameColumns(a: PdfSegment[], b: PdfSegment[]) {
  return a.length === b.length && a.every((part, i) => part.text === b[i].text && Math.abs(center(part) - center(b[i])) <= 6);
}

function bipolarScale(left: string, right: string, marks: PdfSegment[]) {
  return {
    label: `${left} \u2013 ${right}`,
    options: marks.map(({ text }, index) => ({
      label: index === 0 ? left : index === marks.length - 1 ? right : '',
      value: Number(text),
    })),
  };
}

function headerLabels(lines: PdfLine[], start: number, marks: PdfSegment[]) {
  const first = center(marks[0]);
  const halfPitch = (center(marks[1]) - first) / 2;
  const cells: string[][] = marks.map(() => []);
  let uncertain = false;
  for (let i = start - 1; i >= 0 && start - i <= 12 && lines[i].y - lines[start].y <= 90; i--) {
    const line = lines[i];
    if (starter(line) || numericRow(line)) break;
    for (const part of line.segments) {
      if (part.x < first - halfPitch || !/\p{L}/u.test(part.text) || /[?_:]/u.test(part.text)) continue;
      if (line.segments.length === 1 && part.end - part.x > halfPitch * 2) continue;
      const column = marks.findIndex((item, j) =>
        Math.abs(center(item) - center(part)) <= (j < marks.length - 1 ? (center(marks[j + 1]) - center(item)) / 2 : halfPitch));
      if (column >= 0) {
        if (part.end - part.x > halfPitch * 1.15 || line.segments.some((other) =>
          other !== part && /\p{L}/u.test(other.text) && Math.abs(center(marks[column]) - center(other)) < halfPitch)) uncertain = true;
        cells[column].unshift(part.text);
      }
    }
  }
  return { labels: cells.every((cell) => cell.length) ? cells.map((cell) => cell.join(' ')) : undefined, uncertain };
}

function continuedStem(line: PdfLine, last: PdfLine, firstX: number, answerX = Infinity) {
  const text = textOf(line.segments);
  const x = line.segments[0]?.x ?? 0;
  return last.y - line.y <= 19 && x >= firstX - 3 && x <= firstX + 38
    && line.segments.every((part) => part.end < answerX) && !starter(line)
    && /^\p{Ll}/u.test(text) && !pdfScoringField.test(text);
}

export function printedScales(lines: PdfLine[]) {
  const result = new Map<number, { label: string; options: ImportProposalOption[]; last: number; missingLabels?: boolean }>();
  const rows = lines.map(numericRow);
  let prior: { marks: PdfSegment[]; header: ReturnType<typeof headerLabels>; y: number } | undefined;
  for (let start = 0; start < lines.length; start++) {
    const first = lines[start];
    let end = start;
    let scale = rows[start];
    const parts = [];
    if (!scale && starter(first)) {
      parts.push(textOf(first.segments));
      for (let offset = 1; offset <= 4; offset++) {
        const next = lines[start + offset];
        if (!next || lines[start + offset - 1].y - next.y > 19 || starter(next)) break;
        const candidate = rows[start + offset];
        if (candidate && !candidate.right.length) {
          if (candidate.left.length && !continuedStem({ ...next, segments: candidate.left }, lines[start + offset - 1], first.segments[0].x)) break;
          scale = candidate;
          end = start + offset;
          break;
        }
        if (!continuedStem(next, lines[start + offset - 1], first.segments[0].x)) break;
        parts.push(textOf(next.segments));
      }
    }
    if (!scale) continue;
    const left = textOf(scale.left);
    const right = textOf(scale.right);
    if (right) {
      if (!/\p{L}/u.test(left) || !/\p{L}/u.test(right) || ![rows[start - 1], rows[start + 1]].some((other) =>
        other?.right.length && sameColumns(scale.marks, other.marks))) continue;
      result.set(start, { ...bipolarScale(left, right, scale.marks), last: start });
      continue;
    }
    if (!starter(first)) continue;
    if (left) parts.push(left);
    const stable = prior && prior.y - first.y <= 92 && sameColumns(prior.marks, scale.marks);
    const header = stable && prior ? prior.header : headerLabels(lines, start, scale.marks);
    prior = { marks: scale.marks, header, y: first.y };
    const labelX = first.segments[0].x;
    const answerX = scale.marks[0].x - 4;
    while (end + 1 < lines.length && end - start < 6
      && continuedStem(lines[end + 1], lines[end], labelX, answerX)) parts.push(textOf(lines[++end].segments));
    const label = parts.join(' ').replace(/^(\d{1,3})(?=\s+\p{L})/u, '$1.');
    result.set(start, {
      label, last: end, missingLabels: !header.labels || header.uncertain,
      options: scale.marks.map(({ text }, i) => ({ label: header.labels?.[i] ?? text, value: Number(text) })),
    });
    start = end;
  }
  return result;
}

export function sharedSemanticScale(lines: PdfLine[], start: number) {
  const header = lines[start];
  if (!orderedMarks(header.segments)) return;
  const first = center(header.segments[0]);
  const last = center(header.segments.at(-1)!);
  const rows = [];
  for (let i = start + 1; i < lines.length && lines[i - 1].y - lines[i].y <= 36; i++) {
    const segments = [...lines[i].segments];
    const tail = segments.at(-1);
    if (tail && digit.test(tail.text) && tail.x > last + 15) segments.pop();
    const left = segments.filter((part) => center(part) < first - 8);
    const right = segments.filter((part) => center(part) > last + 8);
    const marks = segments.slice(left.length, segments.length - right.length);
    if (!/\p{L}/u.test(textOf(left)) || !/\p{L}/u.test(textOf(right)) || marks.length !== header.segments.length ||
      !marks.every((part, j) => pdfEmptyMark.test(part.text) && Math.abs(center(part) - center(header.segments[j])) <= 8)) break;
    rows.push({ row: lines[i].row, ...bipolarScale(textOf(left), textOf(right), header.segments) });
  }
  if (rows.length >= 2) return rows;
}

export const numberedResponseBlank = /^\d{1,3}\s*[.)]\s+_{3,}\s*(\p{L}.*)$/u;

export function blankScaleLegend(lines: PdfLine[], start: number) {
  const header = lines[start];
  const labels = lines[start + 1];
  if (!orderedMarks(header.segments) || !labels || labels.segments.length !== header.segments.length ||
    header.y - labels.y > 20 || !labels.segments.every((part, i) =>
      /\p{L}/u.test(part.text) && Math.abs(center(part) - center(header.segments[i])) <= 14)) return;
  if (lines.slice(start + 2, start + 9).filter((line) => numberedResponseBlank.test(textOf(line.segments))).length < 2) return;
  const names = labels.segments.map(({ text }) => text);
  const continued = lines[start + 2];
  if (continued?.segments.length === 1 && labels.y - continued.y <= 18 &&
    !starter(continued) && Math.abs(continued.segments[0].x - labels.segments[0].x) <= 10) {
    names[0] += ` ${textOf(continued.segments)}`;
  }
  return header.segments.map(({ text }, index) => ({ label: names[index], value: Number(text) }));
}
