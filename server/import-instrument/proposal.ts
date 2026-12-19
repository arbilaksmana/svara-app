import { Worker } from 'node:worker_threads';
import { interpretInstrument } from './interpret.ts';
import { decodePlainText } from './text.ts';
import { IMPORT_FILE_MAX_BYTES, ImportInputError, importLimit } from './types.ts';
import type { DecodedInstrument, ImportErrorCode, ImportSourceKind, ImportUploadKind } from './types.ts';

type ReadResult = { document: DecodedInstrument; kind?: ImportSourceKind } | { error: { status: number; code: ImportErrorCode; message: string } };

function readFile(kind: Exclude<ImportUploadKind, 'text'>, bytes: Buffer): Promise<Extract<ReadResult, { document: DecodedInstrument }>> {
  return new Promise((resolve, reject) => {
    const pdf = kind === 'pdf' && bytes.subarray(0, 1024).includes(Buffer.from('%PDF-'));
    const worker = new Worker(new URL(pdf ? './pdf.ts' : './file-worker.ts', import.meta.url), {
      workerData: pdf ? new Uint8Array(bytes) : { kind, bytes: new Uint8Array(bytes) },
      execArgv: [],
      stdout: true,
      stderr: true,
      resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 24 },
    });
    worker.stdout.resume();
    worker.stderr.resume();
    const timer = setTimeout(() => {
      reject(importLimit('Berkas terlalu rumit untuk dibaca. Bagi dokumen menjadi bagian yang lebih kecil.'));
      void worker.terminate();
    }, 10_000);
    worker.once('message', (result: ReadResult) => {
      clearTimeout(timer);
      if ('error' in result) reject(new ImportInputError(result.error.status, result.error.code, result.error.message));
      else resolve(result);
      void worker.terminate();
    });
    worker.once('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? importLimit()
        : new ImportInputError(422, 'corrupt_file', 'Berkas tidak dapat dibaca. Simpan ulang berkas atau tempelkan teksnya.'));
    });
    worker.once('exit', () => {
      clearTimeout(timer);
      reject(new ImportInputError(422, 'corrupt_file', 'Pembacaan berkas berhenti. Simpan ulang berkas atau tempelkan teksnya.'));
    });
  });
}

export async function proposeInstrument(kind: ImportUploadKind, bytes: Buffer) {
  if (bytes.length > IMPORT_FILE_MAX_BYTES) throw importLimit('Berkas maksimal 5 MB.');
  if (!bytes.length) throw new ImportInputError(422, 'no_readable_text', 'Sumber kosong. Pilih berkas berisi teks atau tempelkan teks instrumen.');
  if (kind === 'text') {
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new ImportInputError(422, 'invalid_input', 'Teks tidak dapat dibaca. Tempelkan ulang teks instrumen.');
    }
    if (!text.trim()) throw new ImportInputError(422, 'no_readable_text', 'Tempelkan teks instrumen yang tidak kosong.');
    return interpretInstrument(decodePlainText(text), kind);
  }
  const result = await readFile(kind, bytes);
  return interpretInstrument(result.document, result.kind ?? 'pdf');
}
