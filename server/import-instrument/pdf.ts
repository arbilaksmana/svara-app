import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { getDocument, PasswordException } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { TextItem } from 'pdfjs-dist/types/src/display/api';
import { IMPORT_MAX_BLOCKS, IMPORT_PDF_MAX_ITEMS, IMPORT_PDF_MAX_PAGES, IMPORT_TEXT_MAX_CHARS, ImportInputError, importLimit } from './types.ts';
import type { DecodedInstrument, ImportBlock } from './types.ts';

interface Segment { x: number; end: number; text: string }
interface Line { y: number; segments: Segment[] }

function positionedLines(items: TextItem[]): Line[] {
  const sorted = items.filter((item) => item.str.trim() && item.transform.slice(4, 6).every(Number.isFinite))
    .sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4]);
  const lines: Line[] = [];
  for (const item of sorted) {
    const [, , , , x, y] = item.transform;
    let line = lines.at(-1);
    if (!line || Math.abs(line.y - y) > 2.5) {
      line = { y, segments: [] };
      lines.push(line);
    }
    line.segments.push({ x, end: x + item.width, text: item.str.trim() });
  }
  return lines.map((line) => {
    const segments: Segment[] = [];
    for (const part of line.segments.sort((a, b) => a.x - b.x)) {
      const last = segments.at(-1);
      if (last && part.x - last.end < 18) {
        last.text += `${part.x - last.end > 0.5 ? ' ' : ''}${part.text}`;
        last.end = Math.max(last.end, part.end);
      } else segments.push(part);
    }
    return { ...line, segments };
  });
}

function pageBlocks(lines: Line[], width: number, page: number, blocks: ImportBlock[]): void {
  const paragraph = (text: string, row: number) => {
    blocks.push({ index: blocks.length, kind: 'paragraph', text, location: { page, row } });
  };
  // A named question column is stronger matrix evidence than a gap in one line.
  const headerIndex = lines.findIndex(({ segments }) => segments.length >= 2 &&
    segments.some(({ text }) => /^(?:pertanyaan|pernyataan|butir|question|statement|item)$/iu.test(text)));
  if (headerIndex >= 0) {
    const header = lines[headerIndex];
    const question = header.segments.find(({ text }) => /^(?:pertanyaan|pernyataan|butir|question|statement|item)$/iu.test(text))!;
    const heading = header.segments.find(({ text }) => /^(?:jawaban|pilihan|answer|response)$/iu.test(text));
    const options = heading && header.segments.at(-1) === heading
      ? lines[headerIndex + 1]?.segments.filter(({ x }) => x > question.x + 18) ?? []
      : header.segments.filter(({ x }) => x > question.x);
    if (options.length >= 2) {
      const starts = [...header.segments.filter(({ x }) => x <= question.x), ...options];
      const rowFor = (line: Line, row: number) => ({
        index: row,
        cells: starts.map((start, column) => ({
          text: line.segments.filter(({ x }) => x >= start.x - 8 && x < (starts[column + 1]?.x ?? Infinity) - 8).map(({ text }) => text).join(' '),
          column, colSpan: 1, rowSpan: 1, verticalMerge: null,
        })),
      });
      const headerLine = { ...header, segments: starts };
      const rows = [rowFor(headerLine, headerIndex + 1)];
      const first = headerIndex + (heading ? 2 : 1);
      let end = first;
      for (; end < lines.length; end += 1) {
        if (end > first && lines[end - 1].y - lines[end].y > 34) break;
        const row = rowFor(lines[end], end + 1);
        if (!row.cells[starts.indexOf(question)]?.text) break;
        if (starts.indexOf(question) > 0 && !/^\d+[.)]?$/u.test(row.cells[0]?.text ?? '')) {
          const last = rows.at(-1);
          if (rows.length < 2 || row.cells[0]?.text || row.cells.slice(2).some((cell) => cell.text)) break;
          const cell = last?.cells[starts.indexOf(question)];
          if (cell) cell.text += ` ${row.cells[starts.indexOf(question)].text}`;
        } else rows.push(row);
      }
      if (rows.length > 1) {
        lines.slice(0, headerIndex).forEach((line, index) => paragraph(line.segments.map((part) => part.text).join(' '), index + 1));
        blocks.push({ kind: 'table', index: blocks.length, location: { page, row: headerIndex + 1 }, rows });
        lines.slice(end).forEach((line, index) => paragraph(line.segments.map((part) => part.text).join(' '), end + index + 1));
        return;
      }
    }
  }
  const split = width / 2;
  const number = /^\d+[.)]\s/u;
  const sideBySide = lines.filter(({ segments }) =>
    segments.some((part) => part.end <= split && number.test(part.text)) &&
    segments.some((part) => part.x >= split && number.test(part.text)));
  if (sideBySide.length >= 2) {
    // Only switch to column-first reading when both columns contain question lists.
    const first = lines.indexOf(sideBySide[0]);
    const lastParallel = lines.indexOf(sideBySide.at(-1)!);
    let end = lastParallel + 1;
    while (end < lines.length && !lines[end].segments.some((part) => part.x < split && part.end > split)
      && lines[end - 1].y - lines[end].y <= 34) end += 1;
    lines.slice(0, first).forEach((line, index) => paragraph(line.segments.map((part) => part.text).join(' '), index + 1));
    for (const right of [false, true]) {
      lines.slice(first, end).forEach((line, index) => {
        const text = line.segments.filter((part) => (part.x >= split) === right).map((part) => part.text).join(' ');
        if (text) paragraph(text, first + index + 1);
      });
    }
    lines.slice(end).forEach((line, index) => paragraph(line.segments.map((part) => part.text).join(' '), end + index + 1));
    return;
  }
  lines.forEach((line, index) => paragraph(line.segments.map((part) => part.text).join(' '), index + 1));
}

async function decodePdf(data: Uint8Array): Promise<DecodedInstrument> {
  const root = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
  const task = getDocument({
    data, verbosity: 0, useSystemFonts: false, useWorkerFetch: false, useWasm: false,
    enableXfa: false, stopAtErrors: true,
    standardFontDataUrl: `${join(root, 'standard_fonts')}/`,
    cMapUrl: `${join(root, 'cmaps')}/`, cMapPacked: true,
  });
  try {
    const document = await task.promise;
    if (document.numPages > IMPORT_PDF_MAX_PAGES) throw importLimit(`PDF maksimal ${IMPORT_PDF_MAX_PAGES} halaman.`);
    const blocks: ImportBlock[] = [];
    let itemCount = 0;
    let textSize = 0;
    for (let page = 1; page <= document.numPages; page += 1) {
      const source = await document.getPage(page);
      const reader = source.streamTextContent({ disableNormalization: true }).getReader();
      const items: TextItem[] = [];
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        for (const item of (value as { items: TextItem[] }).items) {
          if (typeof item.str !== 'string') continue;
          textSize += item.str.length;
          if (++itemCount > IMPORT_PDF_MAX_ITEMS || textSize > IMPORT_TEXT_MAX_CHARS) throw importLimit();
          items.push(item);
        }
      }
      const lines = positionedLines(items);
      if (lines.length) pageBlocks(lines, source.getViewport({ scale: 1 }).width, page, blocks);
      else blocks.push({ kind: 'paragraph', index: blocks.length, text: '', location: { page } });
      if (blocks.length > IMPORT_MAX_BLOCKS) throw importLimit();
      source.cleanup();
    }
    if (!blocks.some((block) => block.kind === 'table' || block.text.trim())) {
      throw new ImportInputError(422, 'no_readable_text', 'PDF ini tidak memiliki teks yang dapat dibaca. Jika PDF berupa hasil pindai, salin teks dari sumber lain lalu tempelkan.');
    }
    return { blocks };
  } finally {
    await task.destroy().catch(() => {});
  }
}

if (parentPort) {
  const port = parentPort;
  void decodePdf(workerData as Uint8Array).then(
    (document) => port.postMessage({ document }),
    (error: unknown) => {
      const safeError = error instanceof ImportInputError ? error
        : error instanceof PasswordException
          ? new ImportInputError(422, 'encrypted_pdf', 'PDF dilindungi kata sandi. Unggah salinan tanpa kata sandi atau tempelkan teksnya.')
          : new ImportInputError(422, 'corrupt_file', 'PDF tidak dapat dibaca. Unggah PDF lain atau tempelkan teksnya.');
      port.postMessage({ error: { status: safeError.status, code: safeError.code, message: safeError.message } });
    },
  );
}
