import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { getDocument, PasswordException } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { TextItem } from 'pdfjs-dist/types/src/display/api';
import { pdfPageBlocks } from './pdf-layout.ts';
import { IMPORT_MAX_BLOCKS, IMPORT_PDF_MAX_ITEMS, IMPORT_PDF_MAX_PAGES, IMPORT_TEXT_MAX_CHARS, ImportInputError, importLimit } from './types.ts';
import type { DecodedInstrument, ImportBlock } from './types.ts';

async function decodePdf(data: Uint8Array): Promise<DecodedInstrument> {
  const root = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
  const task = getDocument({
    data, verbosity: 0, useSystemFonts: false, useWorkerFetch: false, useWasm: false,
    enableXfa: false, stopAtErrors: true,
    standardFontDataUrl: `${join(root, 'standard_fonts')}/`,
    cMapUrl: `${join(root, 'cmaps')}/`, cMapPacked: true,
  });
  try {
    const document = await task.promise;
    if (document.numPages > IMPORT_PDF_MAX_PAGES) throw importLimit(`PDF maksimal ${IMPORT_PDF_MAX_PAGES} halaman.`);
    const blocks: ImportBlock[] = [];
    let itemCount = 0;
    let textSize = 0;
    for (let page = 1; page <= document.numPages; page += 1) {
      const source = await document.getPage(page);
      const reader = source.streamTextContent({ disableNormalization: true }).getReader();
      const items: TextItem[] = [];
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        for (const item of (value as { items: TextItem[] }).items) {
          if (typeof item.str !== 'string') continue;
          textSize += item.str.length;
          if (++itemCount > IMPORT_PDF_MAX_ITEMS || textSize > IMPORT_TEXT_MAX_CHARS) throw importLimit();
          items.push(item);
        }
      }
      pdfPageBlocks(items, source.getViewport({ scale: 1 }).width, page, blocks);
      if (blocks.length > IMPORT_MAX_BLOCKS) throw importLimit();
      source.cleanup();
    }
    if (!blocks.some((block) => block.kind === 'table' || block.text.trim())) {
      throw new ImportInputError(422, 'no_readable_text', 'PDF ini tidak berisi teks yang bisa dibaca. Unggah dokumen Word atau PDF yang teksnya bisa disalin, atau tempelkan teks.');
    }
    return { blocks };
  } finally {
    await task.destroy().catch(() => {});
  }
}

if (parentPort) {
  const port = parentPort;
  void decodePdf(workerData as Uint8Array).then(
    (document) => port.postMessage({ document }),
    (error: unknown) => {
      const safeError = error instanceof ImportInputError ? error
        : error instanceof PasswordException
          ? new ImportInputError(422, 'encrypted_pdf', 'PDF dilindungi kata sandi. Unggah salinan tanpa kata sandi atau tempelkan teksnya.')
          : new ImportInputError(422, 'corrupt_file', 'PDF tidak dapat dibaca. Unggah PDF lain atau tempelkan teksnya.');
      port.postMessage({ error: { status: safeError.status, code: safeError.code, message: safeError.message } });
    },
  );
}
