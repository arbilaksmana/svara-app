import express from 'express';
import type { Response } from 'express';
import { fail, sendError } from '../http.ts';
import { proposeInstrument } from '../import-instrument/proposal.ts';
import { IMPORT_FILE_MAX_BYTES, IMPORT_TEXT_MAX_CHARS, ImportInputError, importLimit } from '../import-instrument/types.ts';
import { rateLimit, requireAuth, type AuthedRequest } from '../security.ts';

export const surveyImportRouter = express.Router();
const textBody = express.raw({ type: 'application/octet-stream', limit: IMPORT_TEXT_MAX_CHARS * 4, inflate: false });
const fileBody = express.raw({ type: 'application/octet-stream', limit: IMPORT_FILE_MAX_BYTES, inflate: false });
let active = 0;

surveyImportRouter.post('/survey-import/proposal/:kind', requireAuth, (req: AuthedRequest, res: Response, next) => {
  const kind = req.params.kind;
  try {
    if (req.account?.role !== 'creator') fail(403, 'forbidden_role', 'Hanya pembuat survei yang dapat mengimpor instrumen.');
    if (!rateLimit({ key: `survey-import:${req.account.id}`, limit: 20, windowMs: 60_000 })) {
      fail(429, 'rate_limited', 'Terlalu banyak percobaan impor. Coba lagi dalam satu menit.');
    }
    if (kind !== 'docx' && kind !== 'pdf' && kind !== 'text') {
      fail(415, 'unsupported_file', 'Pilih DOCX atau PDF berbasis teks, atau tempelkan teks.');
    }
    if (req.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/octet-stream') {
      fail(415, 'invalid_input', 'Kirim berkas atau teks melalui formulir impor.');
    }
  } catch (error) {
    sendError(res, error);
    return;
  }
  (kind === 'text' ? textBody : fileBody)(req, res, (error?: Error & { type?: string }) => {
    if (error?.type === 'entity.too.large') {
      const limit = importLimit(kind === 'text' ? 'Teks tempelan terlalu panjang.' : 'Berkas maksimal 5 MB.');
      res.status(limit.status).json({ code: limit.code, error: limit.message });
    } else next(error);
  });
}, async (req, res) => {
  const kind = req.params.kind;
  if (active >= 2) {
    res.status(429).json({ code: 'rate_limited', error: 'Impor sedang sibuk. Coba lagi sebentar.' });
    return;
  }
  active += 1;
  try {
    if (kind !== 'docx' && kind !== 'pdf' && kind !== 'text') return;
    const proposal = await proposeInstrument(kind, Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
    res.json({ data: proposal });
  } catch (error) {
    const safe = error instanceof ImportInputError ? error
      : new ImportInputError(422, 'corrupt_file', 'Isi instrumen tidak dapat dibaca. Gunakan berkas lain atau tempelkan teksnya.');
    res.status(safe.status).json({ code: safe.code, error: safe.message });
  } finally {
    active -= 1;
  }
});
