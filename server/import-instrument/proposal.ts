import { Worker } from 'node:worker_threads';
import { IMPORT_FILE_MAX_BYTES, ImportInputError, importLimit } from './types.ts';
import type { ImportProposal, ImportUploadKind } from './types.ts';
import { isImportWorkerReply } from './worker-protocol.ts';
import type { ImportWorkerJob, ImportWorkerReply } from './worker-protocol.ts';

export class ImportWorkerError extends Error {
  constructor() {
    super('Impor tidak dapat diproses saat ini. Coba lagi nanti.');
    this.name = 'ImportWorkerError';
  }
}

type WorkerStage = 'startup' | 'protocol' | 'runtime' | 'exit' | 'decode' | 'interpret';

export async function proposeInstrument(kind: ImportUploadKind, bytes: Buffer): Promise<ImportProposal> {
  if (bytes.length > IMPORT_FILE_MAX_BYTES) throw importLimit('Berkas maksimal 5 MB.');
  if (!bytes.length) throw new ImportInputError(422, 'no_readable_text', 'Sumber kosong. Pilih berkas berisi teks atau tempelkan teks instrumen.');

  return new Promise((resolve, reject) => {
    function internal(stage: WorkerStage) {
      console.error('[survey-import] worker internal failure', { kind, stage });
      reject(new ImportWorkerError());
    }
    let worker: Worker;
    try {
      const input = new Uint8Array(bytes);
      worker = new Worker(new URL('./file-worker.ts', import.meta.url), {
        workerData: { kind, bytes: input } satisfies ImportWorkerJob,
        transferList: [input.buffer],
        execArgv: [],
        stdout: true,
        stderr: true,
        resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 24 },
      });
    } catch {
      internal('startup');
      return;
    }
    worker.stdout.resume();
    worker.stderr.resume();
    let timedOut = false;
    let outOfMemory = false;
    let fault: WorkerStage | undefined;
    let reply: ImportWorkerReply | undefined;
    const timer = setTimeout(() => {
      timedOut = true;
      void worker.terminate().catch(() => {});
    }, 10_000);
    worker.on('message', (message: unknown) => {
      if (reply || !isImportWorkerReply(message, kind)) fault = 'protocol';
      else reply = message;
    });
    worker.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ERR_WORKER_OUT_OF_MEMORY') outOfMemory = true;
      else fault ??= 'runtime';
    });
    worker.once('messageerror', () => { fault = 'protocol'; });
    // The route keeps its slot until the thread has stopped, including after a timeout.
    worker.once('exit', (code) => {
      clearTimeout(timer);
      if (timedOut) reject(importLimit('Isi instrumen terlalu rumit untuk diolah. Bagi dokumen menjadi bagian yang lebih kecil.'));
      else if (outOfMemory) reject(importLimit());
      else if (fault || code !== 0 || !reply) internal(fault ?? 'exit');
      else if (reply.type === 'internal-error') internal(reply.stage);
      else if (reply.type === 'input-error') reject(new ImportInputError(reply.status, reply.code, reply.message));
      else resolve(reply.proposal);
    });
  });
}
