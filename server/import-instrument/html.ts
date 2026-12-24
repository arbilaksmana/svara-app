import sanitizeHtml from 'sanitize-html';
import { cell, DocumentBlocks, TableGrid } from './document-blocks.ts';
import { attr, children, parseXml, tag, text } from './document-xml.ts';
import type { XmlNode } from './document-xml.ts';
import type { DecodedInstrument, ImportListMarker } from './types.ts';
import { IMPORT_MAX_BLOCKS, importLimit } from './types.ts';

const headings = /^h[1-6]$/u;
const containers = new Set(['div', 'section', 'article', 'main', 'header', 'footer', 'blockquote', 'root']);
const paragraphs = new Set(['p', 'pre', 'caption', 'br', 'hr']);
const tableGroups = new Set(['thead', 'tbody', 'tfoot']);
const lists = new Set(['ul', 'ol']);
const lineBlocks = new Set([...containers, 'p', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const forbidden = ['script', 'style', 'iframe', 'object', 'embed', 'template', 'textarea', 'option', 'svg', 'math', 'head'];
const htmlTag = /<(?:!doctype\s+html\b|\/?(?:html|body|head|table|p|div|section|article|main|blockquote|ol|ul|h[1-6]|script|style|iframe)\b)/iu;

export function looksLikeHtml(input: string): boolean {
  return htmlTag.test(input);
}

/** Seperti di browser: baris baru di sumber HTML hanya spasi, kecuali di dalam `pre`. */
function sourceText(element: XmlNode, pre = false): string {
  return pre ? text(element) : text(element).replace(/[\r\n]+/gu, ' ');
}

/** Baris baru di hasilnya hanya berasal dari `br`, batas blok, atau `pre`. */
function htmlText(element: XmlNode, insidePre = false): string {
  const name = tag(element);
  if (name === '#text') return sourceText(element, insidePre);
  if (name === 'br') return '\n';
  if (lists.has(name) || name === 'table') return '';
  const content = children(element).map((item) => htmlText(item, insidePre || name === 'pre')).join('');
  return lineBlocks.has(name) ? `\n${content}\n` : content;
}

function compact(value: string): string {
  return value.split('\n').map((line) => line.replace(/[^\S\n]+/gu, ' ').trim()).filter(Boolean).join('\n');
}

function tableRows(element: XmlNode) {
  const grid = new TableGrid();
  const groups: XmlNode[][] = [];
  let direct: XmlNode[] | undefined;
  for (const item of children(element)) {
    if (tag(item) === '#text') continue;
    if (tag(item) === 'tr') {
      if (!direct) { direct = []; groups.push(direct); }
      direct.push(item);
    } else {
      direct = undefined;
      if (tableGroups.has(tag(item))) groups.push(children(item, 'tr'));
    }
  }
  let index = 0;
  return groups.flatMap((rows) => rows.map((row, ri) => grid.row(++index, children(row)
    .filter((item) => tag(item) === 'td' || tag(item) === 'th').map((item) => ({
      text: compact(htmlText(item)),
      colSpan: htmlSpan(attr(item, 'colspan'), 256),
      rowSpan: htmlSpan(attr(item, 'rowspan'), rows.length - ri, true),
    })))));
}

function htmlSpan(value: string | undefined, max: number, allowZero = false) {
  if (!value || !/^\d+$/u.test(value.trim())) return 1;
  const size = Number(value);
  if (size === 0) return allowZero ? max : 1;
  return Math.min(size, max);
}

export function decodeHtml(input: string): DecodedInstrument {
  // Tokenize to an inert allowlist fragment (no links, styles, scripts or resource loading).
  let tags = 0;
  const fragment = sanitizeHtml(input, {
    allowedTags: ['html', 'body', ...containers, ...paragraphs, ...tableGroups, ...lists,
      'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'table', 'tr', 'td', 'th'],
    allowedAttributes: { td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan'], ol: ['start', 'type'] },
    nonTextTags: forbidden,
    nestingLimit: 72,
    onOpenTag() { if (++tags > IMPORT_MAX_BLOCKS * 4) throw importLimit(); },
  });
  const root = parseXml(`<root>${fragment}</root>`, 'root');
  const output = new DocumentBlocks();

  function list(element: XmlNode, level: number) {
    const ordered = tag(element) === 'ol';
    const lettered = /^[aA]$/u.test(attr(element, 'type') ?? '');
    const start = Math.max(1, Math.min(999, Number(attr(element, 'start')) || 1));
    children(element, 'li').forEach((item, index) => {
      const number = start + index;
      const label = !ordered ? '-' : lettered ? `${String.fromCharCode(97 + (number - 1) % 26)}.` : `${number}.`;
      const marker: ImportListMarker = { label, ordered, level };
      output.paragraph(compact(htmlText(item)), {}, undefined, marker);
      for (const sub of children(item)) {
        if (lists.has(tag(sub))) list(sub, level + 1);
        else if (tag(sub) === 'table') output.table(tableRows(sub));
      }
    });
  }

  function visit(element: XmlNode) {
    let pending = '';
    const flush = () => { output.paragraph(compact(pending)); pending = ''; };
    for (const item of children(element)) {
      const name = tag(item);
      if (name === 'br') { pending += '\n'; continue; }
      if (name === '#text') { pending += sourceText(item); continue; }
      flush();
      if (headings.test(name)) output.paragraph(compact(htmlText(item)), {}, Number(name[1]));
      else if (name === 'table') {
        output.paragraph(compact(htmlText(children(item, 'caption')[0] ?? {})));
        output.table(tableRows(item));
      } else if (lists.has(name)) list(item, 0);
      else if (paragraphs.has(name)) output.paragraph(compact(htmlText(item)));
      else visit(item);
    }
    flush();
  }
  visit(root);
  return output.finish();
}

// Markdown has no merged cell syntax; pipes only encode the individual columns.
function markdownCells(row: string): string[] {
  return row.trim().replace(/^\||(?<!\\)\|$/gu, '').split(/(?<!\\)\|/u).map((value) => value.replaceAll('\\|', '|').trim());
}

/** Simbol yang di-escape (`\*`, `\[`) disisihkan dulu ke area privat Unicode agar tidak dibaca sebagai format. */
function plainMarkdown(value: string): string {
  return value.replace(/\\([!-/:-@[-`{-~])/gu, (_match, symbol: string) => String.fromCharCode(0xe000 + symbol.charCodeAt(0)))
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/gu, '$1')
    .replace(/(\*\*|__|\*|`)(?=\S)(.+?\S|\S)\1/gu, '$2')
    .replace(/[\ue021-\ue07e]/gu, (symbol) => String.fromCharCode(symbol.charCodeAt(0) - 0xe000));
}

/** Alat seperti pandoc melipat di kolom 72; penyunting lain di 70 sampai 100. */
const WRAP_COLUMN = 66;
/** Awal baris yang punya arti sendiri: daftar, judul, kutipan, blok kode, tabel, huruf pilihan, atau `Label:`. */
const startsOwnLine = /^(?:[-*+>|]|#{1,6}\s|`{3}|~{3}|={3}|\d{1,3}[.)]\s|\(?[a-z][.)]\s|[^\s:?.]+(?:\s[^\s:?.]+){0,3}:)/iu;
const choiceLine = /^[^\s/()?]+(?:\s[^\s/()?]+){0,2}(?:\s\/\s[^\s/()?]+(?:\s[^\s/()?]+){0,2})+$/u;

/**
 * Apakah `next` lanjutan `previous` yang dilipat. Markdown sendiri menyambung setiap baris dalam satu
 * paragraf, tetapi instrumen sering ditulis satu butir atau satu pilihan per baris; karena itu baris
 * hanya disambung bila memang tidak muat di baris sebelumnya, atau menjorok di bawah butir yang belum selesai.
 */
function continuesLine(previous: string, next: string | undefined, listItem: boolean): boolean {
  const following = next?.trim();
  if (!following || following.includes('|') || / {2}$|\\$/u.test(previous) || startsOwnLine.test(following)) return false;
  const wrapped = previous.length + 1 + following.split(/\s/u)[0].length > WRAP_COLUMN;
  if (listItem) return wrapped || (/^\s{2}/u.test(next!) && !/[.?!:;)\]]\s*$/u.test(previous) && !choiceLine.test(following));
  return wrapped && !(/[.?!]\s*$/u.test(previous) && /^\p{Lu}/u.test(following));
}

export function decodeMarkdown(source: string): DecodedInstrument {
  const lines = sanitizeHtml(source, { allowedTags: [], allowedAttributes: {}, nonTextTags: forbidden,
    // Keeping Markdown unchanged except for inline HTML and active blocks.
    textFilter: (value) => value.replace(/&(?:amp|lt|gt|quot);/gu,
      (entity) => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"' })[entity] ?? entity),
  }).split(/\r\n?|\n/u);
  if (lines.length > IMPORT_MAX_BLOCKS) throw importLimit();
  const output = new DocumentBlocks();
  let fence: string | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const delimiter = /^(`{3,}|~{3,})/u.exec(line)?.[1];
    if (delimiter && (!fence || delimiter[0] === fence[0] && delimiter.length >= fence.length)) {
      fence = fence ? undefined : delimiter;
      continue;
    }
    if (fence || !line) continue;
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/u.exec(line);
    if (heading) {
      output.paragraph(plainMarkdown(heading[2]), {}, heading[1].length);
      continue;
    }
    if (/^(?:={3,}|-{3,})\s*$/u.test(lines[i + 1] ?? '')) {
      output.paragraph(plainMarkdown(line), {}, lines[++i].trim().startsWith('=') ? 1 : 2);
      continue;
    }
    if (line.includes('|') && lines[i + 1]?.includes('|') &&
      markdownCells(lines[i + 1]).every((column) => /^:?-{3,}:?$/u.test(column))) {
      const rows = [markdownCells(line)];
      i++;
      while (lines[i + 1]?.trim().includes('|')) rows.push(markdownCells(lines[++i]));
      output.table(rows.map((row, index) => ({
        index: index + 1, cells: row.map((value, col) => cell(plainMarkdown(value), col)),
      })));
      continue;
    }
    const marker = /^(\d{1,3}[.)]|[-*+])\s+(.*)$/u.exec(line);
    let content = marker?.[2] ?? line;
    while (continuesLine(lines[i], lines[i + 1], Boolean(marker))) content += ` ${lines[++i].trim()}`;
    output.paragraph(plainMarkdown(content.replace(/\\$/u, '')), {}, undefined, marker
      ? { label: marker[1], ordered: /^\d/u.test(marker[1]), level: 0 } : undefined);
  }
  return output.finish();
}
