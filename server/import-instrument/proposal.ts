import { Worker } from 'node:worker_threads';
import { decodeDocx } from './docx.ts';
import { interpretInstrument } from './interpret.ts';
import { decodePlainText } from './text.ts';
import { IMPORT_FILE_MAX_BYTES, ImportInputError, importLimit } from './types.ts';
import type { DecodedInstrument, ImportErrorCode, ImportSourceKind } from './types.ts';

type PdfResult = { document: DecodedInstrument } | { error: { status: number; code: ImportErrorCode; message: string } };

function readPdf(bytes: Buffer): Promise<DecodedInstrument> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./pdf.ts', import.meta.url), {
      workerData: new Uint8Array(bytes),
      execArgv: [],
      stdout: true,
      stderr: true,
      resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 24 },
    });
    worker.stdout.resume();
    worker.stderr.resume();
    const timer = setTimeout(() => {
      reject(importLimit('PDF terlalu rumit untuk dibaca dalam batas waktu. Bagi PDF atau tempelkan teksnya.'));
      void worker.terminate();
    }, 10_000);
    worker.once('message', (result: PdfResult) => {
      clearTimeout(timer);
      if ('error' in result) reject(new ImportInputError(result.error.status, result.error.code, result.error.message));
      else resolve(result.document);
      void worker.terminate();
    });
    worker.once('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? importLimit()
        : new ImportInputError(422, 'corrupt_file', 'PDF tidak dapat dibaca. Unggah PDF lain atau tempelkan teksnya.'));
    });
    worker.once('exit', () => {
      clearTimeout(timer);
      reject(new ImportInputError(422, 'corrupt_file', 'Pembacaan PDF berhenti. Coba PDF lain atau tempelkan teksnya.'));
    });
  });
}

export async function proposeInstrument(kind: ImportSourceKind, bytes: Buffer) {
  if (bytes.length > IMPORT_FILE_MAX_BYTES) throw importLimit('Berkas maksimal 5 MB.');
  if (!bytes.length) throw new ImportInputError(422, 'no_readable_text', 'Sumber kosong. Pilih berkas berisi teks atau tempelkan teks instrumen.');
  let document: DecodedInstrument;
  if (kind === 'text') {
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new ImportInputError(422, 'invalid_input', 'Teks tidak dapat dibaca. Tempelkan ulang teks instrumen.');
    }
    if (!text.trim()) throw new ImportInputError(422, 'no_readable_text', 'Tempelkan teks instrumen yang tidak kosong.');
    document = decodePlainText(text);
  } else if (kind === 'docx') {
    document = decodeDocx(bytes);
  } else {
    if (!bytes.subarray(0, 1024).includes(Buffer.from('%PDF-'))) {
      throw new ImportInputError(422, 'corrupt_file', 'Tanda berkas PDF tidak ditemukan. Pilih PDF yang valid atau tempelkan teksnya.');
    }
    document = await readPdf(bytes);
  }
  return interpretInstrument(document, kind);
}
