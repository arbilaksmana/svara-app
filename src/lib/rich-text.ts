import sanitizeHtml from 'sanitize-html';

const RICH_TAG = /<\/?(?:p|br|strong|em|u|a|ul|ol|li)\b/i;

/** Pertahanan kedua di sisi render: data lama yang kebetulan memuat tag tidak boleh menjadi HTML mentah. */
const LIMITED_HTML_OPTIONS: sanitizeHtml.IOptions = {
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

export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** HTML render untuk string canonical server. Nilai lama tanpa tag tetap tampil sebagai teks polos. */
export function richTextHtml(value: string | null | undefined): string {
  const text = value ?? '';
  if (!text.trim()) return '';
  if (RICH_TAG.test(text)) return sanitizeHtml(text, LIMITED_HTML_OPTIONS);
  return escapeHtml(text).split(/\r?\n/).map((line) => line || '<br>').join('<br>');
}

export function richTextPlainText(value: string | null | undefined): string {
  return (value ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|li|ul|ol)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

export function richTextEditorValue(html: string): string {
  return richTextPlainText(html) ? html : '';
}
