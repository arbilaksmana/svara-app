import { Router } from 'express';
import type { Response } from 'express';
import {
  accountDeletionPreview,
  accountDeletionSummary,
  confirmAccountDeletion,
  requestAccountDeletion,
} from '../account-deletion.ts';
import { audit, fail, sendError } from '../http.ts';
import { clientIp, rateLimit, requireAuth, type AuthedRequest } from '../security.ts';

/**
 * Rute hapus akun mandiri. Ringkasan dan permintaan butuh sesi; pratinjau/konfirmasi token
 * sengaja publik karena token email itu sendiri adalah bukti akses. Semua respons hanya
 * memuat email tersamarkan; token mentah tidak pernah dikembalikan ke klien.
 */
export const accountRouter = Router();

accountRouter.get('/account/deletion/summary', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const summary = await accountDeletionSummary(req.account!);
    res.json({ data: summary });
  } catch (error) {
    sendError(res, error);
  }
});

accountRouter.post('/account/deletion/request', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    if (!rateLimit({ key: `account-deletion-request:${req.account!.id}`, limit: 5, windowMs: 60 * 60 * 1000 })) {
      fail(429, 'rate_limited', 'Terlalu banyak permintaan hapus akun. Coba lagi beberapa menit lagi.');
    }
    const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
    const result = await requestAccountDeletion(req.account!, {
      mode: body.mode,
      currentPassword: body.current_password,
    });
    await audit(req, 'Minta hapus akun', 'akun', 'berhasil', { mode: result.mode });
    res.status(202).json({ data: result });
  } catch (error) {
    sendError(res, error);
  }
});

accountRouter.get('/account/deletion/confirm', async (req: AuthedRequest, res: Response) => {
  try {
    if (!rateLimit({ key: `account-deletion-preview:${clientIp(req)}`, limit: 30, windowMs: 10 * 60 * 1000 })) {
      fail(429, 'rate_limited', 'Terlalu banyak percobaan. Coba lagi beberapa menit lagi.');
    }
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const preview = await accountDeletionPreview(token);
    res.json({ data: preview });
  } catch (error) {
    sendError(res, error);
  }
});

accountRouter.post('/account/deletion/confirm', async (req: AuthedRequest, res: Response) => {
  try {
    if (!rateLimit({ key: `account-deletion-confirm:${clientIp(req)}`, limit: 20, windowMs: 10 * 60 * 1000 })) {
      fail(429, 'rate_limited', 'Terlalu banyak percobaan konfirmasi. Coba lagi beberapa menit lagi.');
    }
    const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
    const token = typeof body.token === 'string' ? body.token : '';
    const result = await confirmAccountDeletion(token);
    res.json({ data: result });
  } catch (error) {
    sendError(res, error);
  }
});
