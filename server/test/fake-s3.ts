import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

export interface FakeS3Object {
  body: Buffer;
  contentType: string | null;
}

export interface FakeS3Server {
  url: string;
  bucket: string;
  objects: Map<string, FakeS3Object>;
  close: () => Promise<void>;
}

function xmlError(code: string, message: string): string {
  return `<Error><Code>${code}</Code><Message>${message}</Message></Error>`;
}

function sendXml(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { 'Content-Type': 'application/xml', 'Content-Length': String(Buffer.byteLength(body)) });
  res.end(body);
}

async function bodyOf(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

/**
 * Server S3-compatible minimum untuk tes: path-style, tanpa auth karena kredensial tetap
 * ditandatangani AWS SDK tetapi fake tidak perlu memverifikasinya. Semua objek privat:
 * satu-satunya akses adalah operasi S3 API yang dipanggil adapter server.
 */
export async function startFakeS3(bucket = 'svara-test-bucket'): Promise<FakeS3Server> {
  const objects = new Map<string, FakeS3Object>();
  const server: Server = createServer((req, res) => {
    void (async () => {
      const method = req.method ?? '';
      const url = new URL(req.url ?? '/', 'http://fake-s3.local');
      const parts = url.pathname.split('/').filter(Boolean).map((part) => decodeURIComponent(part));
      if (parts.length < 2 || parts[0] !== bucket) {
        sendXml(res, 404, xmlError('NoSuchBucket', 'Bucket tidak dikenal fake S3.'));
        return;
      }
      const key = parts.slice(1).join('/');
      if (!key) {
        sendXml(res, 400, xmlError('InvalidRequest', 'Key kosong.'));
        return;
      }
      if (method === 'PUT') {
        if (req.headers['if-none-match'] === '*' && objects.has(key)) {
          sendXml(res, 412, xmlError('PreconditionFailed', 'Object already exists.'));
          return;
        }
        const body = await bodyOf(req);
        objects.set(key, { body, contentType: typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : null });
        res.writeHead(200, { ETag: '"fake-etag"' });
        res.end();
        return;
      }
      if (method === 'GET') {
        const object = objects.get(key);
        if (!object) {
          sendXml(res, 404, xmlError('NoSuchKey', 'Key tidak ada.'));
          return;
        }
        res.writeHead(200, {
          'Content-Length': String(object.body.length),
          'Content-Type': object.contentType ?? 'application/octet-stream',
          ETag: '"fake-etag"',
        });
        res.end(object.body);
        return;
      }
      if (method === 'HEAD') {
        const object = objects.get(key);
        if (!object) {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200, {
          'Content-Length': String(object.body.length),
          'Content-Type': object.contentType ?? 'application/octet-stream',
          ETag: '"fake-etag"',
        });
        res.end();
        return;
      }
      if (method === 'DELETE') {
        objects.delete(key);
        res.writeHead(204);
        res.end();
        return;
      }
      sendXml(res, 405, xmlError('MethodNotAllowed', 'Metode tidak didukung fake S3.'));
    })().catch((error) => {
      if (!res.headersSent) sendXml(res, 500, xmlError('InternalError', error instanceof Error ? error.message : 'fake error'));
      else res.end();
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return {
    url: `http://127.0.0.1:${address.port}`,
    bucket,
    objects,
    close: async () => {
      server.closeAllConnections();
      server.close();
      await once(server, 'close');
    },
  };
}
