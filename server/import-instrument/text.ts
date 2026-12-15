import type { DecodedInstrument, ImportParagraphBlock } from './types.ts';
import { IMPORT_MAX_BLOCKS, IMPORT_TEXT_MAX_CHARS, ImportInputError, importLimit } from './types.ts';

/** Teks tempel didekode apa adanya per baris; kosong tetap ada agar batas paragraf tidak hilang. */
export function decodePlainText(input: string): DecodedInstrument {
  if (input.length > IMPORT_TEXT_MAX_CHARS) {
    throw new ImportInputError(413, 'input_too_large', `Teks tempelan maksimal ${IMPORT_TEXT_MAX_CHARS.toLocaleString('id-ID')} karakter.`, {
      max: IMPORT_TEXT_MAX_CHARS,
    });
  }
  const lines = input.replace(/\r\n/gu, '\n').replace(/\r/gu, '\n').split('\n');
  if (lines.length > IMPORT_MAX_BLOCKS) throw importLimit();
  const blocks: ImportParagraphBlock[] = lines.map((line, index) => {
    const indentMatch = /^[\t ]*/u.exec(line)?.[0] ?? '';
    const indent = [...indentMatch].reduce((total, char) => total + (char === '\t' ? 4 : 1), 0);
    return {
      kind: 'paragraph',
      index,
      text: line.trimEnd(),
      indent,
      location: { paragraph: index + 1 },
    };
  });
  return { blocks };
}
