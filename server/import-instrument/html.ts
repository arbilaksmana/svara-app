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
const forbidden = ['script', 'style', 'iframe', 'object', 'embed', 'template', 'textarea', 'option', 'svg', 'math', 'head'];
const htmlTag = /<(?:!doctype\s+html\b|\/?(?:html|body|head|table|p|div|section|article|main|blockquote|ol|ul|h[1-6]|script|style|iframe)\b)/iu;

export function looksLikeHtml(input: string): boolean {
  return htmlTag.test(input);
}

function htmlText(element: XmlNode): string {
  if (tag(element) === '#text') return text(element);
  if (tag(element) === 'br') return '\n';
  if (lists.has(tag(element)) || tag(element) === 'table') return '';
  return children(element).map(htmlText).join('');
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
      output.paragraph(compact(children(item).map((part) => tag(part) === 'p' ? `${htmlText(part)}\n` : htmlText(part)).join('')), {}, undefined, marker);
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
      if (name === '#text') { pending += text(item); continue; }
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
export function markdownCells(row: string): string[] {
  return row.trim().replace(/^\||(?<!\\)\|$/gu, '').split(/(?<!\\)\|/u).map((value) => value.replaceAll('\\|', '|').trim());
}

function plainMarkdown(value: string): string {
  return value.replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/gu, '$1')
    .replace(/(\*\*|__|\*|`)(?=\S)(.+?\S|\S)\1/gu, '$2');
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
    output.paragraph(plainMarkdown(marker?.[2] ?? line), {}, undefined, marker
      ? { label: marker[1], ordered: /^\d/u.test(marker[1]), level: 0 } : undefined);
  }
  return output.finish();
}
