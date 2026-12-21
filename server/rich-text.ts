import sanitizeHtml from 'sanitize-html';
import { fail } from './http.ts';

/** HTML yang boleh dipakai creator untuk purpose/instructions/hint. Tidak ada style, class, atau img. */
const RICH_TEXT_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: ['p', 'br', 'strong', 'em', 'u', 'a', 'ul', 'ol', 'li'],
  allowedAttributes: { a: ['href', 'target', 'rel'] },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: { a: ['http', 'https', 'mailto'] },
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
  transformTags: {
    a: (tagName, attribs) => ({
      tagName,
      attribs: attribs.href ? { ...attribs, target: '_blank', rel: 'noopener noreferrer' } : {},
    }),
  },
  nestingLimit: 24,
};

export function htmlByteLimitForPlainLimit(plainLimit: number): number {
  return Math.min(24_000, plainLimit * 8 + 1_000);
}

/** Teks polos untuk validasi panjang dan kanal non-HTML. Tag block diberi baris baru lebih dahulu. */
export function stripRichText(html: string): string {
  const withBreaks = html
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/<\/(?:p|li|ul|ol)>/giu, '\n')
    .replace(/<(?:ul|ol)[^>]*>/giu, '\n');
  // The sanitizer serializes text as HTML again. Decode only that final layer, not literal entities in the source.
  const escapeValues: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>' };
  return sanitizeHtml(withBreaks, { allowedTags: [], allowedAttributes: {} })
    .replace(/&(?:amp|lt|gt);/gu, (entity) => escapeValues[entity])
    .replace(/\n{3,}/gu, '\n\n').trim();
}

function normalizeWhitespaceOutsidePre(html: string): string {
  return html.replace(/<p>(?:\s|&nbsp;|<br\s*\/?>)*<\/p>/giu, '');
}

/**
 * Sanitasi input rich-text di batas server. Batas lama tetap dihitung dari teks polos; HTML sendiri
 * dibatasi agar markup bersarang/duplikat tidak menjadi amplification payload.
 */
export function sanitizeRichTextInput(raw: unknown, field: string, plainMax: number): string {
  if (typeof raw !== 'string') fail(422, 'validation_error', `${field} wajib berupa teks.`, { field });
  const htmlMax = htmlByteLimitForPlainLimit(plainMax);
  if (raw.length > htmlMax) {
    fail(422, 'validation_error', `${field} terlalu panjang (maksimal ${plainMax} karakter teks).`, { field, max: plainMax });
  }
  const sanitized = normalizeWhitespaceOutsidePre(sanitizeHtml(raw, RICH_TEXT_OPTIONS)).trim();
  const plainLength = stripRichText(sanitized).length;
  if (plainLength > plainMax) {
    fail(422, 'validation_error', `${field} maksimal ${plainMax} karakter.`, { field, max: plainMax });
  }
  return sanitized;
}

/** Varian nullable untuk hint; string kosong tetap NULL seperti kontrak lama. */
export function sanitizeRichTextOrNull(raw: unknown, field: string, plainMax: number): string | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const html = sanitizeRichTextInput(raw, field, plainMax);
  return stripRichText(html) ? html : null;
}
