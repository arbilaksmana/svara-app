import { parentPort, workerData } from 'node:worker_threads';
import { decodeCsv } from './csv.ts';
import { decodeDocx } from './docx.ts';
import { corruptDocument, readUtf8 } from './document-blocks.ts';
import { attr, children, xmlPart } from './document-xml.ts';
import { decodeHtml, decodeMarkdown, looksLikeHtml } from './html.ts';
import { interpretInstrument } from './interpret.ts';
import { decodeOdf } from './odf.ts';
import { officeParts } from './office-package.ts';
import { decodePptx } from './pptx.ts';
import { decodeRtf } from './rtf.ts';
import { decodePlainText } from './text.ts';
import { decodeXlsx } from './xlsx.ts';
import type { DecodedInstrument, ImportSourceKind, ImportUploadKind } from './types.ts';
import { IMPORT_TEXT_MAX_CHARS, ImportInputError, importLimit } from './types.ts';
import type { ImportWorkerJob, ImportWorkerReply } from './worker-protocol.ts';

const compound = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const zip = [0x50, 0x4b, 0x03, 0x04];

function hasBinaryControl(source: string) {
  for (let index = 0; index < source.length; index++) {
    const code = source.charCodeAt(index);
    if (code < 32 && code !== 9 && code !== 10 && code !== 13 || code === 127) return true;
  }
  return false;
}

function mismatch(): never {
  throw new ImportInputError(415, 'format_mismatch', 'Isi berkas tidak cocok dengan format yang dipilih. Ekspor ulang dokumen, lalu unggah lagi.');
}

function decode(kind: Exclude<ImportUploadKind, 'text'>, bytes: Uint8Array): { kind: ImportSourceKind; document: DecodedInstrument } {
  if (/^\s*%PDF-\d\.\d/u.test(Buffer.from(bytes.subarray(0, 1024)).toString('latin1'))) return mismatch();
  if (compound.every((byte, index) => bytes[index] === byte)) {
    if (kind === 'docx') return { kind, document: decodeDocx(bytes) };
    const replacement = { doc: 'docx', xls: 'xlsx', ppt: 'pptx' };
    if (kind === 'doc' || kind === 'xls' || kind === 'ppt') {
      throw new ImportInputError(415, 'legacy_office_format',
        `Format .${kind} sudah lama. Simpan sebagai .${replacement[kind]} lewat Simpan Sebagai (Save As), lalu unggah lagi.`);
    }
    throw new ImportInputError(415, 'unsupported_file',
      'Berkas Office ini memakai format lama atau terkunci. Simpan sebagai .docx, .xlsx, atau .pptx tanpa kata sandi, lalu unggah lagi.');
  }
  if (zip.every((byte, index) => bytes[index] === byte)) {
    if (kind === 'docx') return { kind, document: decodeDocx(bytes) };
    const parts = officeParts(bytes);
    const mime = Object.hasOwn(parts, 'mimetype') ? readUtf8(parts.mimetype).trim() : '';
    const manifest = Object.hasOwn(parts, '[Content_Types].xml') ? xmlPart(parts, '[Content_Types].xml', 'Types') : undefined;
    const mimeType = new Map(children(manifest, 'Override').map((item) => [attr(item, 'PartName'), attr(item, 'ContentType')]));
    const office = 'application/vnd.openxmlformats-officedocument.';
    const recognized = [
      ...(mimeType.get('/xl/workbook.xml') === `${office}spreadsheetml.sheet.main+xml` ? ['xlsx'] : []),
      ...(mimeType.get('/ppt/presentation.xml') === `${office}presentationml.presentation.main+xml` ? ['pptx'] : []),
      ...(Object.hasOwn(parts, 'word/document.xml') ? ['docx'] : []),
      ...(mime === 'application/vnd.oasis.opendocument.text' ? ['odt'] : []),
      ...(mime === 'application/vnd.oasis.opendocument.spreadsheet' ? ['ods'] : []),
    ];
    if (recognized.length !== 1 || recognized[0] !== kind) return mismatch();
    if (kind === 'xlsx') return { kind, document: decodeXlsx(parts) };
    if (kind === 'pptx') return { kind, document: decodePptx(parts) };
    if (kind === 'ods' || kind === 'odt') return { kind, document: decodeOdf(parts, kind) };
    return mismatch();
  }
  const rtf = Buffer.from(bytes.subarray(0, 64)).toString('latin1').replace(/^(?:\xef\xbb\xbf)?\s*/u, '');
  if (/^\{\\rtf\d+\b/iu.test(rtf)) {
    if (kind !== 'rtf') return mismatch();
    return { kind, document: decodeRtf(Buffer.from(bytes).toString('latin1').replace(/^\xef\xbb\xbf/u, '')) };
  }
  if (kind !== 'html' && kind !== 'md' && kind !== 'csv') throw corruptDocument();
  let source: string;
  try {
    source = readUtf8(bytes);
  } catch (error) {
    if (kind !== 'csv') throw error;
    throw new ImportInputError(422, 'corrupt_file', 'Karakter di berkas CSV tidak dapat dibaca. Simpan ulang sebagai CSV UTF-8, lalu unggah lagi.');
  }
  if (source.length > IMPORT_TEXT_MAX_CHARS) throw importLimit();
  if (hasBinaryControl(source)) throw corruptDocument();
  if (kind === 'html' && !looksLikeHtml(source)) return mismatch();
  if (kind === 'csv') {
    if (/^\s*<(?:!doctype|html|table|\?xml)\b/iu.test(source)) return mismatch();
    return { kind, document: decodeCsv(source) };
  }
  if (kind === 'md' && /^\s*<(?:!doctype|html|\?xml)\b/iu.test(source)) return mismatch();
  return { kind, document: kind === 'html' ? decodeHtml(source) : decodeMarkdown(source) };
}

function decodePastedText(bytes: Uint8Array): DecodedInstrument {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new ImportInputError(422, 'invalid_input', 'Teks tidak dapat dibaca. Tempelkan ulang teks instrumen.');
  }
  if (!text.trim()) throw new ImportInputError(422, 'no_readable_text', 'Tempelkan teks instrumen yang tidak kosong.');
  return decodePlainText(text);
}

async function processJob({ kind, bytes }: ImportWorkerJob): Promise<ImportWorkerReply> {
  let stage: 'decode' | 'interpret' = 'decode';
  try {
    let decoded: { kind: ImportSourceKind; document: DecodedInstrument };
    if (kind === 'text') decoded = { kind, document: decodePastedText(bytes) };
    else if (kind === 'pdf' && Buffer.from(bytes.subarray(0, 1024)).includes('%PDF-')) {
      const { decodePdf } = await import('./pdf.ts');
      decoded = { kind, document: await decodePdf(bytes) };
    } else decoded = decode(kind, bytes);
    stage = 'interpret';
    return { type: 'proposal', proposal: interpretInstrument(decoded.document, decoded.kind) };
  } catch (error) {
    if (error instanceof ImportInputError) {
      return { type: 'input-error', status: error.status, code: error.code, message: error.message };
    }
    return { type: 'internal-error', stage };
  }
}

if (parentPort) {
  const port = parentPort;
  port.postMessage(await processJob(workerData as ImportWorkerJob));
  port.close();
}
