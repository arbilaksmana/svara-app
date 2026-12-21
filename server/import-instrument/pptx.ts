import { corruptDocument, DocumentBlocks, span, TableGrid } from './document-blocks.ts';
import { attr, child, children, tag, text, xmlPart } from './document-xml.ts';
import type { XmlNode } from './document-xml.ts';
import { relationshipRef, relationships } from './office-package.ts';
import type { ImportListMarker } from './types.ts';

function drawingText(paragraph: XmlNode): string {
  return children(paragraph).map((item) => {
    const name = tag(item);
    if (name === 'br') return '\n';
    if (name === 'r' || name === 'fld') return text(child(item, 't'));
    return '';
  }).join('');
}

function slides(parts: Record<string, Uint8Array>) {
  const main = 'ppt/presentation.xml';
  const root = xmlPart(parts, main, 'presentation');
  const links = relationships(parts, main);
  const ids = children(child(root, 'sldIdLst'), 'sldId');
  if (!ids.length) throw corruptDocument();
  return ids.map((item) => {
    const link = links.get(relationshipRef(item));
    if (link?.type !== 'slide') throw corruptDocument();
    return link.target;
  });
}

function onFlag(value?: string) { return value === '1' || value === 'true'; }

export function decodePptx(parts: Record<string, Uint8Array>) {
  const output = new DocumentBlocks();
  for (const [index, part] of slides(parts).entries()) {
    const root = xmlPart(parts, part, 'sld');
    const tree = child(child(root, 'cSld'), 'spTree');
    if (!tree) throw corruptDocument();
    const location = { page: index + 1 };
    function shapes(tree: XmlNode) {
      for (const shape of children(tree)) {
        if (tag(shape) === 'grpSp') shapes(shape);
        if (tag(shape) === 'sp') {
          const placeholder = child(child(child(shape, 'nvSpPr'), 'nvPr'), 'ph');
          const isTitle = /^(?:title|ctrTitle)$/u.test(attr(placeholder, 'type') ?? '');
          const body = child(shape, 'txBody');
          const counters = new Map<number, number>();
          children(body, 'p').forEach((item, i) => {
            const properties = child(item, 'pPr');
            const level = Math.min(8, Number(attr(properties, 'lvl')) || 0);
            const inherited = child(child(body, 'lstStyle'), `lvl${level + 1}pPr`);
            const bullet = child(properties, 'buNone') ? undefined : child(properties, 'buAutoNum') ?? child(inherited, 'buAutoNum');
            const glyph = child(properties, 'buNone') ? undefined : child(properties, 'buChar') ?? child(inherited, 'buChar');
            let marker: ImportListMarker | undefined;
            if (bullet) {
              const number = (counters.get(level) ?? (Number(attr(bullet, 'startAt')) || 1) - 1) + 1;
              counters.set(level, number);
              const label = /^alpha/iu.test(attr(bullet, 'type') ?? '') ? String.fromCharCode(97 + (number - 1) % 26) : String(number);
              marker = { label: `${label}.`, level, ordered: true };
            } else if (glyph) marker = { label: '-', level, ordered: false };
            output.paragraph(drawingText(item), location, isTitle && i === 0 ? index === 0 ? 1 : 2 : undefined, marker);
          });
        }
        if (tag(shape) === 'graphicFrame') {
          const table = child(child(child(shape, 'graphic'), 'graphicData'), 'tbl');
          if (!table) continue;
          const grid = new TableGrid();
          output.table(children(table, 'tr').map((row, i) => grid.row(i + 1, children(row, 'tc').map((item) => ({
            text: children(child(item, 'txBody'), 'p').map(drawingText).join('\n'),
            colSpan: span(attr(item, 'gridSpan')), rowSpan: span(attr(item, 'rowSpan')),
            covered: onFlag(attr(item, 'hMerge')) || onFlag(attr(item, 'vMerge')), explicitCoverage: true,
          })))), location);
        }
      }
    }
    shapes(tree);
  }
  return output.finish();
}
