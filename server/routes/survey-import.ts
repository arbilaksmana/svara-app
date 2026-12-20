import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { ApiError, fail, sendError } from '../http.ts';
import { buildExcelImportTemplate } from '../import-instrument/excel-template-download.ts';
import { ImportWorkerError, proposeInstrument } from '../import-instrument/proposal.ts';
import type { ImportUploadKind } from '../import-instrument/types.ts';
import { IMPORT_FILE_MAX_BYTES, IMPORT_TEXT_MAX_CHARS, ImportInputError, importLimit } from '../import-instrument/types.ts';
import { allowSurveyCreate, rateLimit, requireAuth, type AuthedRequest } from '../security.ts';

export const surveyImportRouter = express.Router();
const DRAFT_MAX_BYTES = 2 * 1024 * 1024;
const BODY_DEADLINE_MS = 15_000;
const acceptedKinds = new Set<ImportUploadKind>(['docx', 'pdf', 'text', 'xlsx', 'ods', 'csv', 'odt', 'pptx', 'rtf', 'html', 'md', 'doc', 'xls', 'ppt']);
function isUploadKind(value: unknown): value is ImportUploadKind {
  return typeof value === 'string' && (acceptedKinds as ReadonlySet<string>).has(value);
}

let active = 0;

function takeImportSlot() {
  if (active >= 2) fail(429, 'rate_limited', 'Impor sedang sibuk. Coba lagi sebentar.');
  active += 1;
  return () => { active -= 1; };
}

function readImportBody(req: Request, limit: number, tooLarge: Error): Promise<Buffer> {
  if (Number(req.get('content-length')) > limit) return Promise.reject(tooLarge);
  if (req.get('content-encoding') && req.get('content-encoding')?.toLowerCase() !== 'identity') {
    return Promise.reject(new ApiError(415, 'invalid_body', 'Isi impor harus dikirim tanpa kompresi HTTP.'));
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const timer = setTimeout(() => stop(new ApiError(408, 'request_timeout', 'Unggahan terlalu lama. Coba lagi.')), BODY_DEADLINE_MS);
    function cleanup() {
      clearTimeout(timer);
      req.off('data', onData).off('end', onEnd).off('close', onClose);
    }
    function stop(error: Error) {
      cleanup();
      req.pause();
      reject(error);
    }
    function onData(chunk: Buffer) {
      size += chunk.length;
      if (size > limit) stop(tooLarge);
      else chunks.push(chunk);
    }
    function onEnd() {
      cleanup();
      resolve(Buffer.concat(chunks, size));
    }
    function onClose() {
      stop(new ApiError(400, 'invalid_body', 'Unggahan terputus.'));
    }
    if (req.destroyed) onClose();
    else req.on('close', onClose).on('end', onEnd).on('data', onData);
  });
}

function sendImportError(req: Request, res: Response, error: unknown) {
  if (res.destroyed || (req.destroyed && !req.complete)) return;
  if (!req.complete) {
    if (error instanceof ApiError && error.status === 408) res.set('Connection', 'close');
    else {
      // Drain without buffering so a client still sending bytes can receive the rejection.
      const timer = setTimeout(() => req.destroy(), BODY_DEADLINE_MS);
      req.once('close', () => clearTimeout(timer));
      req.resume();
    }
  }
  if (error instanceof ImportInputError) res.status(error.status).json({ code: error.code, error: error.message });
  else if (error instanceof ImportWorkerError) res.status(500).json({ code: 'internal_error', error: error.message });
  else sendError(res, error);
}

export async function parseImportDraftBody(req: AuthedRequest, res: Response, next: NextFunction) {
  let release: (() => void) | undefined;
  try {
    if (req.account?.role !== 'creator') fail(403, 'forbidden_role', 'Hanya pembuat survei yang dapat membuat survei.');
    if (!allowSurveyCreate(req.account.id)) fail(429, 'rate_limited', 'Terlalu banyak survei dibuat dalam satu jam. Coba lagi nanti.');
    if (!req.is('application/json')) fail(415, 'invalid_body', 'Kirim data draf sebagai JSON.');
    release = takeImportSlot();
    const bytes = await readImportBody(req, DRAFT_MAX_BYTES,
      new ApiError(413, 'payload_too_large', 'Isi draf terlalu besar (maksimal 2 MB). Kurangi pertanyaan atau panjang teks.'));
    try {
      req.body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch {
      fail(400, 'invalid_json', 'Isi permintaan bukan JSON yang valid.');
    }
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      fail(400, 'invalid_json', 'Isi draf harus berupa objek JSON.');
    }
  } catch (error) {
    sendImportError(req, res, error);
    return;
  } finally {
    release?.();
  }
  next();
}

surveyImportRouter.get('/survey-import/template.xlsx', requireAuth, (req: AuthedRequest, res) => {
  if (req.account?.role !== 'creator') {
    res.status(403).json({ code: 'forbidden_role', error: 'Hanya pembuat survei yang dapat mengunduh template instrumen.' });
    return;
  }
  res.attachment('template-instrumen-svara.xlsx').send(Buffer.from(buildExcelImportTemplate()));
});

surveyImportRouter.post('/survey-import/proposal/:kind', requireAuth, async (req: AuthedRequest, res: Response) => {
  const kind = req.params.kind;
  let release: (() => void) | undefined;
  try {
    if (req.account?.role !== 'creator') fail(403, 'forbidden_role', 'Hanya pembuat survei yang dapat mengimpor instrumen.');
    if (!rateLimit({ key: `survey-import:${req.account.id}`, limit: 20, windowMs: 60_000 })) {
      fail(429, 'rate_limited', 'Terlalu banyak percobaan impor. Coba lagi dalam satu menit.');
    }
    if (!isUploadKind(kind)) {
      fail(415, 'unsupported_file', 'Pilih salah satu format dokumen yang tercantum, atau tempelkan teks.');
    }
    if (req.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/octet-stream') {
      fail(415, 'invalid_input', 'Kirim berkas atau teks melalui formulir impor.');
    }
    release = takeImportSlot();
    const bytes = await readImportBody(req, kind === 'text' ? IMPORT_TEXT_MAX_CHARS * 4 : IMPORT_FILE_MAX_BYTES,
      importLimit(kind === 'text' ? 'Teks tempelan terlalu panjang.' : 'Berkas maksimal 5 MB.'));
    const proposal = await proposeInstrument(kind, bytes);
    res.json({ data: proposal });
  } catch (error) {
    sendImportError(req, res, error);
  } finally {
    release?.();
  }
});
