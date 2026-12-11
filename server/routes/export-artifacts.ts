import { Router } from 'express';
import type { Response } from 'express';
import { artifactDownloadHeaders, markArtifactDownloaded, openArtifactForDownload } from '../export-artifacts.ts';
import { pipeStoredObject } from '../storage.ts';
import { clientIp, rateLimit, type AuthedRequest } from '../security.ts';
import { fail, sendError } from '../http.ts';

export const exportArtifactsRouter = Router();

exportArtifactsRouter.get('/export-artifacts/:id/download', async (req: AuthedRequest, res: Response) => {
  try {
    if (!rateLimit({ key: `export-artifact:${clientIp(req)}:${req.params.id}`, limit: 40, windowMs: 10 * 60 * 1000 })) {
      fail(429, 'rate_limited', 'Terlalu banyak percobaan unduhan. Coba lagi nanti.');
    }
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const { row, object } = await openArtifactForDownload(req.params.id, token);
    for (const [name, value] of Object.entries(artifactDownloadHeaders(row))) res.setHeader(name, value);
    if (object.size !== null) res.setHeader('Content-Length', String(object.size));
    await markArtifactDownloaded(row.id);
    await pipeStoredObject(res, object);
  } catch (error) {
    if (res.headersSent) {
      res.destroy(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    sendError(res, error);
  }
});
