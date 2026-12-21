import { corruptDocument, DocumentBlocks, MAX_COLUMNS, span, TableGrid } from './document-blocks.ts';
import { attr, child, children, tag, text, xmlPart } from './document-xml.ts';
import type { XmlNode } from './document-xml.ts';
import { IMPORT_MAX_BLOCKS, importLimit } from './types.ts';

function odfText(element: XmlNode): string {
  const name = tag(element);
  if (name === '#text') return text(element);
  if (name === 's') return ' '.repeat(span(attr(element, 'c')));
  if (name === 'tab') return '\t';
  if (name === 'line-break') return '\n';
  if (name === 'annotation' || name === 'note' || name === 'frame') return '';
  return children(element).map(odfText).join('');
}

function cellText(item: XmlNode): string {
  const stored = children(item).filter((item) => tag(item) === 'p' || tag(item) === 'h').map(odfText).join('\n');
  if (stored.trim()) return stored;
  for (const field of ['string-value', 'value', 'date-value', 'time-value', 'boolean-value']) {
    const value = attr(item, field);
    if (value !== undefined) return value;
  }
  return '';
}

function repeat(value?: string): number {
  if (!value) return 1;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) throw corruptDocument();
  return number;
}

function tableRows(table: XmlNode) {
  const grid = new TableGrid();
  let index = 0;
  let units = 0;
  const flags = new Set(['table-header-rows', 'table-rows', 'table-row-group']);
  function collect(node: XmlNode): XmlNode[] {
    return children(node).flatMap((item) => tag(item) === 'table-row' ? [item] : flags.has(tag(item)) ? collect(item) : []);
  }
  return collect(table).flatMap((row) => {
    const inputs = children(row).filter((item) => tag(item) === 'table-cell' || tag(item) === 'covered-table-cell').map((item) => ({
      repeat: repeat(attr(item, 'number-columns-repeated')),
      covered: tag(item) === 'covered-table-cell',
      text: cellText(item),
      colSpan: span(attr(item, 'number-columns-spanned')),
      rowSpan: span(attr(item, 'number-rows-spanned')),
      explicitCoverage: true,
    }));
    while (inputs.length) {
      const last = inputs.at(-1);
      if (last && !last.text.trim() && !last.covered && last.colSpan === 1 && last.rowSpan === 1) inputs.pop();
      else break;
    }
    const repeated = repeat(attr(row, 'number-rows-repeated'));
    const first = index + 1;
    index += repeated;
    if (!Number.isSafeInteger(index)) throw importLimit();
    if (!inputs.length) return [];
    const width = inputs.reduce((sum, item) => sum + item.repeat, 0);
    units += repeated * width;
    if (width > MAX_COLUMNS || units > IMPORT_MAX_BLOCKS) throw importLimit();
    const cells = inputs.flatMap((item) => Array.from({ length: item.repeat }, () => item));
    return Array.from({ length: repeated }, (_, i) => grid.row(first + i, cells));
  });
}

function styles(parts: Record<string, Uint8Array>, root: XmlNode): XmlNode[] {
  const roots = Object.hasOwn(parts, 'styles.xml') ? [root, xmlPart(parts, 'styles.xml', 'document-styles')] : [root];
  return roots.flatMap((element) => [
    ...children(child(element, 'automatic-styles')), ...children(child(element, 'styles')),
  ]);
}

export function decodeOdf(parts: Record<string, Uint8Array>, kind: 'ods' | 'odt') {
  const root = xmlPart(parts, 'content.xml', 'document-content');
  const body = child(child(root, 'body'), kind === 'ods' ? 'spreadsheet' : 'text');
  if (!body) throw corruptDocument();
  const namedStyles = styles(parts, root);
  const output = new DocumentBlocks();
  if (kind === 'ods') {
    const hidden = new Set(namedStyles.filter((item) =>
      tag(item) === 'style' && attr(child(item, 'table-properties'), 'display') === 'false').map((item) => attr(item, 'name')));
    children(body, 'table').forEach((item, i) => {
      if (attr(item, 'display') === 'false' || hidden.has(attr(item, 'style-name'))) {
        output.skipSheet(attr(item, 'name') ?? '', i + 1);
      } else output.table(tableRows(item), { table: i + 1 });
    });
  } else {
    const lists = new Map(namedStyles.filter((item) => tag(item) === 'list-style').map((item) => [attr(item, 'name'), item]));
    function walk(element: XmlNode) {
      for (const item of children(element)) {
        const name = tag(item);
        if (name === 'h') output.paragraph(odfText(item), {}, span(attr(item, 'outline-level')));
        else if (name === 'p') {
          const style = (attr(item, 'style-name') ?? '').replaceAll('_20_', ' ');
          const level = /^heading\s*([1-6])$/iu.exec(style)?.[1];
          output.paragraph(odfText(item), {}, /^title$/iu.test(style) ? 1 : level ? Number(level) : undefined);
        } else if (name === 'table') output.table(tableRows(item));
        else if (name === 'list') list(item, 1);
        else if (name === 'section') walk(item);
      }
    }
    function list(element: XmlNode, level: number, inherited?: string) {
      const name = attr(element, 'style-name') ?? inherited;
      const format = children(lists.get(name)).find((item) => Number(attr(item, 'level')) === level);
      const ordered = format !== undefined && tag(format) === 'list-level-style-number';
      const lettered = /^[aA]$/u.test(attr(format, 'num-format') ?? '');
      let number = Number(attr(format, 'start-value')) || 1;
      for (const item of children(element, 'list-item')) {
        number = Number(attr(item, 'start-value')) || number;
        const label = !ordered ? '-' : lettered ? `${String.fromCharCode(97 + (number - 1) % 26)}.` : `${number}.`;
        let first = true;
        for (const part of children(item)) {
          if (tag(part) === 'p' || tag(part) === 'h') {
            output.paragraph(odfText(part), {}, undefined, first ? { label, ordered, level: level - 1 } : undefined);
            first = false;
          } else if (tag(part) === 'list') list(part, level + 1, name);
          else if (tag(part) === 'table') output.table(tableRows(part));
        }
        number++;
      }
    }
    walk(body);
  }
  return output.finish();
}
