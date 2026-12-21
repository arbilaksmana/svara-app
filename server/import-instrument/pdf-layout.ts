import type { TextItem } from 'pdfjs-dist/types/src/display/api';
import { instructionScaleRange, type ScaleRange } from './instructions.ts';
import type { ImportBlock, ImportParagraphBlock, ImportProposalOption, ImportTableRow } from './types.ts';
import { IMPORT_MAX_QUESTIONS, IMPORT_MAX_OPTIONS, importLimit } from './types.ts';
import { blankScaleLegend, center, pdfEmptyMark, pdfItemPrefix, pdfScoringField, printedScales, sharedSemanticScale, textOf } from './pdf-scales.ts';
import type { PdfLine as Line, PdfSegment as Segment } from './pdf-scales.ts';

const nameOfNumberColumn = /^(?:no\.?|nomor|number|#)$/iu;
export const pdfQuestionHeader = /^(?:butir(?: (?:pertanyaan|pernyataan))?|indikator|pertanyaan|pernyataan|question|statement|item)$/iu;
export const pdfDirection = /^(?:arah|\+\s*\/\s*[-\u2212\u2013])$/iu;
const sectionMarker = /^[A-Z]\d*[.)]\s+\S/u;
const itemNumber = /^\d{1,3}\s*[.)]?$/u;
const legendDefinition = /(?:^|[\s;:])(?:[A-Z]{1,5}|\d{1,2})\s*=/u;
const answerGroup = /^(?:jawaban|pilihan(?: jawaban)?|answer|response)$/iu;
const otherPreamble = /^(?:[a-z]\d*[.)]\s|\d|(?:bagian|section|subbagian|aspek|dimensi|nama|tanggal|identitas|biodata|judul|tujuan|petunjuk|instruksi)\b|\p{L}+(?:\s+\p{L}+){0,3}\s*:)/iu;

function positionedLines(items: TextItem[]): Line[] {
  const sorted = items.filter((item) => item.str.trim() && Number.isFinite(item.width) && item.transform.slice(4, 6).every(Number.isFinite))
    .sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4]);
  const lines: Line[] = [];
  for (const item of sorted) {
    const [, , , , x, y] = item.transform;
    let line = lines.at(-1);
    if (!line || line.y - y > 2.5) {
      line = { y, row: lines.length + 1, segments: [] };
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
  const grid = grouped ? subheader : right;
  const below = lines[index + 1];
  const numericLabels = !grouped && grid.length >= 3 && grid.every(({ text }) => /^\d{1,2}$/u.test(text)) && below &&
    lines[index].y - below.y <= 20 && below.segments.length === grid.length && below.segments.every((part, i) =>
      /^\p{L}{1,8}$/u.test(part.text) && Math.abs(center(part) - center(grid[i])) <= 10);
  const answers = numericLabels
    ? grid.map((part, i) => ({ ...part, text: `${part.text} = ${below.segments[i].text}` }))
    : grid;
  const choiceCount = answers.filter(({ text }) => !pdfDirection.test(text)).length;
  if (choiceCount < 2 || answers.length > choiceCount + 1) return;
  if (choiceCount > IMPORT_MAX_OPTIONS) throw importLimit();
  return { columns: [...left, question, ...answers], question, number, aspect, staggeredGroup, firstRow: index + (grouped || numericLabels ? 2 : 1) };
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
    if (pdfScoringField.test(text)) break;
    if (questionCount > 0 && line.segments.length >= 2 &&
      line.segments.every((part) => pdfEmptyMark.test(part.text) && center(part) >= answerEdge)) continue;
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
  const number = /^(\d{1,3})\s*[.)](?:\s|$)/u;
  const pairs = lines.flatMap(({ segments }, i) => {
    const left = number.exec(segments[0].text);
    if (!left) return [];
    const offset = segments.findIndex((part, j) => j > 0 && part.x - segments[0].x > width * 0.28
      && part.x - segments[j - 1].end >= 9 && number.test(part.text));
    if (offset < 0) return [];
    return [{ i, x: segments[offset].x, left: Number(left[1]), right: Number(number.exec(segments[offset].text)?.[1]) }];
  });
  const aligned = pairs.filter((pair, i) => [pairs[i - 1], pairs[i + 1]].some((other) =>
    other && Math.abs(other.x - pair.x) <= 10 && (other.left - pair.left) * (other.right - pair.right) > 0));
  if (!aligned.length && pairs.length === 1) {
    const pair = pairs[0];
    const mirrored = lines.slice(pair.i + 1, pair.i + 7).filter(({ segments }) => {
      const left = segments.filter((part) => part.x < pair.x - 4);
      const right = segments.filter((part) => part.x >= pair.x - 4);
      return positionedOption(left) && positionedOption(right);
    });
    if (mirrored.length >= 2) aligned.push(pair);
  }
  if (!aligned.length) return;
  const first = aligned[0].i;
  const split = Math.min(...aligned.map(({ x }) => x)) - 3;
  let end = aligned[aligned.length - 1].i + 1;
  while (end < lines.length && !lines[end].segments.some((part) => part.x < split && part.end > split)
    && lines[end - 1].y - lines[end].y <= 34 && !pdfScoringField.test(textOf(lines[end].segments))) end++;
  return { first, end, split };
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

function bipolarPreamble(lines: Line[], scaleIndex: number, options: ImportProposalOption[], width: number) {
  if (options.length < 3 || !options[0].label || !options.at(-1)?.label || options.slice(1, -1).some(({ label }) => label)) return;
  const end = scaleIndex - 1;
  function prose(index: number) {
    const line = lines[index];
    const part = line?.segments.length === 1 ? line.segments[0] : undefined;
    return part && /^\p{L}/u.test(part.text) && /\p{Ll}/u.test(part.text) && !/[?_|]/u.test(part.text)
      && !otherPreamble.test(part.text) && !pdfScoringField.test(part.text) ? part : undefined;
  }
  const last = prose(end);
  if (!last || lines[end].y - lines[scaleIndex].y > 32) return;
  let start = end;
  for (let i = end - 1; i >= 0; i--) {
    const part = prose(i);
    if (!part || Math.abs(part.x - last.x) > 8 || lines[i].y - lines[i + 1].y > 19 || /[.!:;]$/u.test(part.text)) break;
    // An uppercase continuation is safe to join only if the preceding line fills the text width.
    if (part.end < width - part.x - 40 && !/^\p{Ll}/u.test(lines[i + 1].segments[0].text)) break;
    start = i;
  }
  const text = lines.slice(start, end + 1).map(({ segments }) => textOf(segments)).join(' ');
  const range = instructionScaleRange(text);
  const values = options.flatMap(({ value }) => value === null ? [] : [value]);
  if (range && values.length === options.length) {
    const choiceRange: ScaleRange = [Math.min(...values), Math.max(...values)];
    const instruction = Math.min(...range) === choiceRange[0] && Math.max(...range) === choiceRange[1];
    return { start, end, text, instruction, choiceRange: instruction ? undefined : choiceRange };
  }
  if (start < end) return { start, end, text, instruction: false };
}

const optionLetter = /^([a-z])\s*[.)]\s+(.+)$/iu;
const printedValue = /^[+-]?\d+(?:[.,]\d+)?$/u;

function positionedOption(segments: Segment[]) {
  if (segments.length < 2) return;
  const last = segments.at(-1)!;
  const choice = optionLetter.exec(textOf(segments.slice(0, -1)));
  if (choice && printedValue.test(last.text) && last.x - segments.at(-2)!.end >= 6) {
    return { letter: choice[1].toLowerCase(), label: choice[2], value: Number(last.text.replace(',', '.')), x: last.x };
  }
}

function positionedChoices(lines: Line[], start: number) {
  const intro = textOf(lines[start].segments);
  if (!pdfItemPrefix.test(intro)) return;
  const parts = [intro];
  const firstX = lines[start].segments[0].x;
  const choices = [];
  let i = start + 1;
  let choiceX: number | undefined;
  let scoreX: number | undefined;
  for (; i < lines.length && i - start <= 56 && lines[i - 1].y - lines[i].y <= 29; i++) {
    const { segments } = lines[i];
    const text = textOf(segments);
    if (pdfItemPrefix.test(text) || pdfScoringField.test(text)) break;
    const choice = positionedOption(segments);
    if (choice && choice.letter.charCodeAt(0) === 97 + choices.length
      && Math.abs(segments[0].x - (choiceX ?? segments[0].x)) <= 8
      && Math.abs(choice.x - (scoreX ?? choice.x)) <= 10) {
      choices.push({ label: choice.label, value: choice.value });
      choiceX ??= segments[0].x;
      scoreX ??= choice.x;
    } else if (!choices.length && parts.length < 6 && segments[0].x >= firstX - 3 && segments[0].x < firstX + 42
      && !/[?:]$/u.test(parts.at(-1) ?? '') && /^\p{L}/u.test(text) && !optionLetter.test(text)) {
      parts.push(text);
    } else break;
  }
  if (choices.length < 2) return;
  const next = lines[i];
  if (next && lines[i - 1].y - next.y <= 29 && optionLetter.test(textOf(next.segments))) return;
  return { label: parts.join(' '), options: choices, last: i - 1 };
}

function wrappedChoicePrompt(lines: Line[], start: number) {
  const initial = textOf(lines[start].segments);
  if (!pdfItemPrefix.test(initial) || /[?:]$/u.test(initial) || positionedOption(lines[start].segments)) return;
  const parts = [initial];
  const x = lines[start].segments[0].x;
  for (let i = start + 1; i < lines.length - 1 && i <= start + 6; i++) {
    const line = lines[i];
    const text = textOf(line.segments);
    if (lines[i - 1].y - line.y > 20 || line.segments[0].x < x - 3 || line.segments[0].x > x + 25 ||
      !/^\p{Ll}/u.test(text) || optionLetter.test(text) || pdfScoringField.test(text)) break;
    parts.push(text);
    if (/[?:]$/u.test(text) && /^\s*(?:\[\s*\]|\(\s*\)|[\u25a1\u25cb\u2610]|a[.)]\s)/iu.test(textOf(lines[i + 1].segments))) {
      return { text: parts.join(' '), end: i };
    }
  }
}

export function pdfPageBlocks(items: TextItem[], width: number, page: number, blocks: ImportBlock[]): void {
  const lines = positionedLines(items);
  const paragraph = (text: string, row: number, fields: Pick<ImportParagraphBlock,
    'headingLevel' | 'pdfScale' | 'pdfScaleLabelsUnresolved' | 'pdfLayoutUnresolved' | 'pdfResponseLegend' | 'pdfScaleInstructions' | 'pdfInstructionChoiceRange'> = {}) => {
    blocks.push({ index: blocks.length, kind: 'paragraph', text, location: { page, row }, ...fields });
  };
  if (!lines.length) {
    blocks.push({ kind: 'paragraph', index: blocks.length, text: '', location: { page } });
    return;
  }
  const responseLegends = new Map(lines.flatMap((line, index) => {
    const legend = blankScaleLegend(lines, index);
    return legend ? [[line.row, legend] as const] : [];
  }));
  const columns = lines.some((_, index) => matrixHeader(lines, index)) ? undefined : columnSplit(lines, width);
  const regions = !columns ? [lines] : [
    lines.slice(0, columns.first),
    ...[false, true].map((right) => lines.slice(columns.first, columns.end).flatMap((line) => {
      const segments = line.segments.filter((part) => (part.x >= columns.split) === right);
      return segments.length ? [{ ...line, segments }] : [];
    })),
    lines.slice(columns.end),
  ];
  for (const region of regions) readRegion(region);

  function readRegion(lines: Line[]) {
    const headers = lines.map((_, index) => matrixHeader(lines, index));
    const scales = printedScales(lines);
    const sharedScales = lines.map((_, index) => sharedSemanticScale(lines, index));
    const preambles = new Map(lines.flatMap((_, index) => {
      const options = sharedScales[index]?.[0].options ?? (!scales.has(index - 1) ? scales.get(index)?.options : undefined);
      const preamble = options && bipolarPreamble(lines, index, options, width);
      return preamble ? [[preamble.start, preamble] as const] : [];
    }));
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const row = line.row;
      const tableStart = headers[i + 1]?.staggeredGroup ? i + 1 : i;
      const header = headers[tableStart];
      const table = header && readMatrix(lines, tableStart, header);
      if (table) {
        const rows = table.rows.map((entry) => ({ ...entry, index: lines[entry.index - 1].row }));
        blocks.push({ kind: 'table', index: blocks.length, location: { page, row }, rows });
        i = table.end - 1;
        continue;
      }
      const text = textOf(line.segments).replace(/^(\d{1,3})\s+([.)])(?=\s)/u, '$1$2');
      const next = lines[i + 1];
      const responseLegend = responseLegends.get(row);
      if (responseLegend) {
        paragraph(text, row, { pdfResponseLegend: responseLegend });
        i++;
        continue;
      }
      const shared = sharedScales[i];
      if (shared) {
        for (const { row, label, options } of shared) paragraph(label, row, { pdfScale: options });
        i += shared.length;
        continue;
      }
      const scale = scales.get(i) ?? positionedChoices(lines, i);
      if (scale) {
        paragraph(scale.label.replace(/^(\d{1,3})\s+([.)])(?=\s)/u, '$1$2'), row, {
          pdfScale: scale.options,
          pdfScaleLabelsUnresolved: 'missingLabels' in scale && scale.missingLabels === true,
        });
        i = scale.last;
        continue;
      }
      const wrapped = wrappedOpenPrompt(lines, i, text, headers) ?? wrappedChoicePrompt(lines, i);
      if (wrapped) {
        paragraph(wrapped.text, row);
        i = wrapped.end;
        continue;
      }
      const preamble = preambles.get(i);
      if (preamble) {
        paragraph(preamble.text, row, preamble.instruction ? { pdfScaleInstructions: true }
          : preamble.choiceRange ? { pdfInstructionChoiceRange: preamble.choiceRange } : {});
        i = preamble.end;
        continue;
      }
      const followsLegend = legendDefinition.test(text) && next && !headers[i + 1] &&
        line.y - next.y <= 19 && Math.abs(line.segments[0].x - next.segments[0].x) <= 6 &&
        !/^(?:[A-Z]\d*[.)]|\d+[.)]|bagian\b)/iu.test(textOf(next.segments));
      const multipleNumbers = line.segments.slice(1).some((part, offset) =>
        part.x - line.segments[offset].end > 14 && /^\d{1,3}\s*[.)](?:\s|$)/u.test(part.text));
      paragraph(followsLegend ? `${text} ${textOf(next.segments)}` : text, row, {
        headingLevel: headers[i + 1] && sectionMarker.test(text) ? 2 : undefined,
        pdfLayoutUnresolved: pdfItemPrefix.test(text) && multipleNumbers,
      });
      if (followsLegend) i++;
    }
  }
}
