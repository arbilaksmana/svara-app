const RICH_TAG = /<\/?(?:p|br|strong|em|u|a|ul|ol|li)\b/i;

/*
 * Pertahanan kedua di sisi render: data lama yang kebetulan memuat tag tidak boleh menjadi HTML mentah.
 * Sanitasi utama tetap `server/rich-text.ts` (sanitize-html) saat data disimpan. Di sini daftar izin
 * yang sama ditulis ulang tanpa pustaka itu, karena parsernya menambah sekitar 100 KB gzip ke formulir
 * responden. Aman karena keluaran hanya disusun dari tiga bentuk: tag tetap tanpa atribut, tautan dengan
 * href yang sudah diperiksa, dan teks yang di-escape. Kesetaraan dengan server diuji di
 * `server/test/bundle-split.test.ts`; ubah kedua daftar izin bersamaan.
 */
const ALLOWED_TAGS = new Set(['p', 'br', 'strong', 'em', 'u', 'a', 'ul', 'ol', 'li']);
/** Isi tag ini bukan teks untuk dibaca, jadi ikut dibuang. */
const DROPPED_WITH_CONTENT = new Set(['script', 'style', 'textarea', 'option']);
/** Tag pembuka yang menutup tag sejenis di atasnya, sama seperti parser browser. */
const CLOSES_OPEN: Record<string, string> = { p: 'p', ul: 'p', ol: 'p', li: 'li', a: 'a' };
const NESTING_LIMIT = 24;

const TOKEN = /[^<]+|<!--[\s\S]*?-->|<(\/?)([a-z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^'">])*)>|<(?![a-z/!?])/giy;
const ATTRIBUTE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"' };

function decodeEntities(value: string): string {
  return value.replace(/&(?:(amp|lt|gt|quot)|#(\d{1,7})|#x([0-9a-f]{1,6}));/gi, (entity, name?: string, decimal?: string, hex?: string) => {
    if (name) return ENTITY[name.toLowerCase()];
    const code = decimal ? Number(decimal) : Number.parseInt(hex ?? '', 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
  });
}

/** Atribut href pertama bila skemanya http, https, mailto, atau alamat relatif; selain itu null. */
function safeHref(attributes: string): { present: boolean; href: string | null } {
  for (const [, name, double, single, bare] of attributes.matchAll(ATTRIBUTE)) {
    if (name.toLowerCase() !== 'href') continue;
    const href = decodeEntities(double ?? single ?? bare ?? '');
    // Browser mengabaikan spasi dan karakter kontrol di dalam skema, jadi pemeriksaan juga begitu.
    // eslint-disable-next-line no-control-regex
    const compact = href.replace(/[\u0000-\u0020]+/g, '');
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(compact)?.[1].toLowerCase();
    const allowed = scheme ? ['http', 'https', 'mailto'].includes(scheme) : !/^[\\/]{2}/.test(compact);
    return { present: href !== '', href: allowed ? href : null };
  }
  return { present: false, href: null };
}

function openingTag(tag: string, attributes: string): string {
  if (tag === 'br') return '<br />';
  if (tag !== 'a') return `<${tag}>`;
  const { present, href } = safeHref(attributes);
  if (!present) return '<a>';
  const link = href === null ? '' : ` href="${href.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')}"`;
  return `<a${link} target="_blank" rel="noopener noreferrer">`;
}

function limitedHtml(input: string): string {
  const open: string[] = [];
  let html = '';
  let dropping: string | null = null;
  TOKEN.lastIndex = 0;
  // Berhenti di tag yang tidak pernah ditutup: sisanya bukan teks, dan parser HTML juga membuangnya.
  for (let match = TOKEN.exec(input); match; match = TOKEN.exec(input)) {
    const [token, slash, name, attributes] = match;
    const tag = name?.toLowerCase();
    if (dropping) {
      if (slash && tag === dropping) dropping = null;
    } else if (!tag) {
      if (!token.startsWith('<!--')) html += token.replace(/&(?!(?:[a-z][a-z0-9]*|#\d+|#x[0-9a-f]+);)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    } else if (slash) {
      const depth = open.lastIndexOf(tag);
      if (depth >= 0) html += open.splice(depth).reverse().map((item) => `</${item}>`).join('');
      // Dua penutup tanpa pembuka ini tetap menghasilkan elemen di parser HTML.
      else if (tag === 'p') html += '<p></p>';
      else if (tag === 'br') html += '<br />';
    } else if (DROPPED_WITH_CONTENT.has(tag)) {
      dropping = tag;
    } else if (ALLOWED_TAGS.has(tag)) {
      while (open.length > 0 && open.at(-1) === CLOSES_OPEN[tag]) html += `</${open.pop()}>`;
      if (open.length >= NESTING_LIMIT) continue;
      html += openingTag(tag, attributes);
      if (tag !== 'br') open.push(tag);
    }
  }
  return html + open.reverse().map((item) => `</${item}>`).join('');
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** HTML render untuk string canonical server. Nilai lama tanpa tag tetap tampil sebagai teks polos. */
export function richTextHtml(value: string | null | undefined): string {
  const text = value ?? '';
  if (!text.trim()) return '';
  if (RICH_TAG.test(text)) return limitedHtml(text);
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
