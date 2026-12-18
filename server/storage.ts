import { createReadStream, createWriteStream } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

/** Namespace object storage aplikasi. Prefix ini juga menjadi prefix key di bucket S3. */
export type StorageArea = 'guardian-evidence' | 'org-privacy' | 'survey-images' | 'export-files';

export interface PutStorageObjectOptions {
  contentType?: string;
  /** false = create-once; driver lokal memakai wx, driver S3 memakai If-None-Match: *. */
  overwrite?: boolean;
}

export interface StoredObject {
  body: Readable;
  size: number | null;
  contentType: string | null;
}

export interface ObjectStorage {
  put(key: string, body: Buffer | Readable, options?: PutStorageObjectOptions): Promise<void>;
  get(key: string): Promise<StoredObject | null>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  /** Menutup client driver yang dibuat eksplisit; singleton objectStorage() tidak ditutup per request. */
  close?(): void;
}

interface S3StorageConfig {
  driver: 's3';
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

interface LocalStorageConfig {
  driver: 'local';
}

type StorageConfig = S3StorageConfig | LocalStorageConfig;

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function parseForcePathStyle(raw: string | undefined): boolean {
  const value = raw?.trim().toLowerCase();
  if (!value) return false;
  if (value === '1' || value === 'true' || value === 'yes') return true;
  if (value === '0' || value === 'false' || value === 'no') return false;
  throw new Error('S3_FORCE_PATH_STYLE harus 1/0 atau true/false.');
}

function validateS3Endpoint(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('S3_ENDPOINT harus URL http/https yang valid.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('S3_ENDPOINT harus memakai skema http atau https.');
  }
  if (url.username || url.password) {
    throw new Error('S3_ENDPOINT tidak boleh memuat kredensial; gunakan S3_ACCESS_KEY_ID dan S3_SECRET_ACCESS_KEY.');
  }
  return raw;
}

function validateBucket(bucket: string): string {
  if (!/^[^\s/\\]{1,128}$/u.test(bucket)) {
    throw new Error('S3_BUCKET harus nama bucket tanpa spasi atau garis miring.');
  }
  return bucket;
}

function validateRegion(region: string): string {
  if (!/^[^\s]{1,64}$/u.test(region)) throw new Error('S3_REGION tidak valid.');
  return region;
}

/** Pesan error fungsi ini sengaja tidak memuat nilai variabel karena beberapa nilai adalah rahasia. */
function readStorageConfig(env: NodeJS.ProcessEnv): StorageConfig {
  const driver = nonEmpty(env.STORAGE_DRIVER) ?? 'local';
  if (driver === 'local') return { driver };
  if (driver !== 's3') throw new Error('STORAGE_DRIVER harus local atau s3.');

  const endpoint = nonEmpty(env.S3_ENDPOINT);
  const region = nonEmpty(env.S3_REGION);
  const bucket = nonEmpty(env.S3_BUCKET);
  const accessKeyId = nonEmpty(env.S3_ACCESS_KEY_ID);
  const secretAccessKey = nonEmpty(env.S3_SECRET_ACCESS_KEY);
  const missing: string[] = [];
  if (!endpoint) missing.push('S3_ENDPOINT');
  if (!region) missing.push('S3_REGION');
  if (!bucket) missing.push('S3_BUCKET');
  if (!accessKeyId) missing.push('S3_ACCESS_KEY_ID');
  if (!secretAccessKey) missing.push('S3_SECRET_ACCESS_KEY');
  if (missing.length > 0) {
    throw new Error(`Konfigurasi STORAGE_DRIVER=s3 belum lengkap; variabel wajib belum diisi: ${missing.join(', ')}.`);
  }

  return {
    driver,
    endpoint: validateS3Endpoint(endpoint!),
    region: validateRegion(region!),
    bucket: validateBucket(bucket!),
    accessKeyId: accessKeyId!,
    secretAccessKey: secretAccessKey!,
    forcePathStyle: parseForcePathStyle(env.S3_FORCE_PATH_STYLE),
  };
}

/** Ringkasan masalah konfigurasi untuk startup; tidak pernah memuat nilai rahasia. */
export function storageConfigurationProblem(env: NodeJS.ProcessEnv = process.env): string | null {
  try {
    readStorageConfig(env);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** Root driver local per namespace; default dan variabel env sama dengan perilaku penyimpanan lama. */
export function localStorageRoot(area: StorageArea, env: NodeJS.ProcessEnv = process.env): string {
  const configured: Record<StorageArea, string | undefined> = {
    'guardian-evidence': env.GUARDIAN_EVIDENCE_DIR?.trim(),
    'org-privacy': env.ORG_PRIVACY_DIR?.trim(),
    'survey-images': env.SURVEY_IMAGES_DIR?.trim(),
    'export-files': env.EXPORT_FILES_DIR?.trim(),
  };
  const fallback: Record<StorageArea, string> = {
    'guardian-evidence': './var/guardian-evidence',
    'org-privacy': './var/org-privacy',
    'survey-images': './var/survey-images',
    'export-files': './var/export-files',
  };
  return resolve(configured[area] || fallback[area]);
}

export function storageObjectKey(area: StorageArea, objectName: string): string {
  return `${area}/${objectName}`;
}

/** Pembaca modul lama mengembalikan Buffer utuh; helper ini menjaga antarmuka itu di atas driver stream. */
export async function streamToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

/**
 * Salin object ke respons HTTP tanpa menampung seluruh byte di memori. Galat sebelum header terkirim
 * dilempar agar route dapat menjawab 500; galat setelah sebagian byte terkirim hanya dapat memutus respons.
 */
export async function pipeStoredObject(res: ServerResponse, object: StoredObject): Promise<void> {
  try {
    await pipeline(object.body, res);
  } catch (error) {
    if (!res.headersSent && !res.destroyed) throw error;
    if (!res.destroyed) res.destroy(error instanceof Error ? error : new Error(String(error)));
  }
}

function assertSafeStorageKey(key: string): { area: StorageArea; parts: string[] } {
  if (!key || key.length > 1024 || key.includes('\\') || key.startsWith('/') || key.endsWith('/')) {
    throw new Error('Object storage key tidak valid.');
  }
  const parts = key.split('/');
  const [area, ...objectParts] = parts;
  if ((area !== 'guardian-evidence' && area !== 'org-privacy' && area !== 'survey-images' && area !== 'export-files') || objectParts.length === 0) {
    throw new Error('Object storage key tidak valid.');
  }
  for (const part of parts) {
    if (!part || part === '.' || part === '..' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(part)) {
      throw new Error('Object storage key tidak aman: path traversal terdeteksi.');
    }
  }
  return { area, parts: objectParts };
}

class LocalObjectStorage implements ObjectStorage {
  constructor(private readonly env: NodeJS.ProcessEnv) {}

  private pathFor(key: string): string {
    const { area, parts } = assertSafeStorageKey(key);
    const root = localStorageRoot(area, this.env);
    const path = resolve(root, ...parts);
    const rootWithSeparator = root.endsWith(sep) ? root : `${root}${sep}`;
    if (!path.startsWith(rootWithSeparator)) throw new Error('Object storage path keluar dari root lokal.');
    return path;
  }

  async put(key: string, body: Buffer | Readable, options: PutStorageObjectOptions = {}): Promise<void> {
    const path = this.pathFor(key);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    if (Buffer.isBuffer(body)) {
      await writeFile(path, body, { mode: 0o600, flag: options.overwrite === false ? 'wx' : 'w' });
      return;
    }
    await pipeline(body, createWriteStream(path, { mode: 0o600, flags: options.overwrite === false ? 'wx' : 'w' }));
  }

  async get(key: string): Promise<StoredObject | null> {
    const path = this.pathFor(key);
    try {
      const info = await stat(path);
      if (!info.isFile()) return null;
      return { body: createReadStream(path), size: info.size, contentType: null };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') return null;
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await unlink(this.pathFor(key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      return (await stat(this.pathFor(key))).isFile();
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') return false;
      throw error;
    }
  }
}

function isS3NotFound(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { name?: unknown; $metadata?: { httpStatusCode?: unknown } };
  return candidate.$metadata?.httpStatusCode === 404
    || candidate.name === 'NotFound'
    || candidate.name === 'NoSuchKey'
    || candidate.name === '404';
}

async function s3BodyToReadable(body: unknown): Promise<Readable> {
  if (body instanceof Readable) return body;
  const transform = body && typeof body === 'object'
    ? (body as { transformToByteArray?: unknown }).transformToByteArray
    : undefined;
  if (typeof transform === 'function') {
    const bytes = await (transform as () => Promise<Uint8Array>).call(body);
    return Readable.from(Buffer.from(bytes));
  }
  throw new Error('Respons S3 GetObject tidak memuat stream body Node.js.');
}

class S3ObjectStorage implements ObjectStorage {
  private readonly client: S3Client;

  constructor(private readonly config: S3StorageConfig) {
    this.client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: config.forcePathStyle,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    });
  }

  async put(key: string, body: Buffer | Readable, options: PutStorageObjectOptions = {}): Promise<void> {
    assertSafeStorageKey(key);
    await this.client.send(new PutObjectCommand({
      Bucket: this.config.bucket,
      Key: key,
      Body: body,
      ContentType: options.contentType,
      ...(options.overwrite === false ? { IfNoneMatch: '*' } : {}),
    }));
  }

  async get(key: string): Promise<StoredObject | null> {
    assertSafeStorageKey(key);
    try {
      const response = await this.client.send(new GetObjectCommand({ Bucket: this.config.bucket, Key: key }));
      if (!response.Body) return null;
      return {
        body: await s3BodyToReadable(response.Body),
        size: typeof response.ContentLength === 'number' ? response.ContentLength : null,
        contentType: response.ContentType ?? null,
      };
    } catch (error) {
      if (isS3NotFound(error)) return null;
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    assertSafeStorageKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.config.bucket, Key: key }));
  }

  async exists(key: string): Promise<boolean> {
    assertSafeStorageKey(key);
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.config.bucket, Key: key }));
      return true;
    } catch (error) {
      if (isS3NotFound(error)) return false;
      throw error;
    }
  }

  close(): void {
    this.client.destroy();
  }
}

function createFromConfig(config: StorageConfig, env: NodeJS.ProcessEnv): ObjectStorage {
  return config.driver === 'local' ? new LocalObjectStorage(env) : new S3ObjectStorage(config);
}

/** Buat driver baru. Dipakai skrip migrasi dan tes yang perlu lifecycle client eksplisit. */
export function createObjectStorage(env: NodeJS.ProcessEnv = process.env): ObjectStorage {
  return createFromConfig(readStorageConfig(env), env);
}

let cachedFingerprint: string | null = null;
let cachedStorage: ObjectStorage | null = null;

/** Driver runtime bersama. Fingerprint mencakup konfigurasi agar tes/perubahan env tidak memakai client usang. */
export function objectStorage(env: NodeJS.ProcessEnv = process.env): ObjectStorage {
  const config = readStorageConfig(env);
  const fingerprint = JSON.stringify(config);
  if (!cachedStorage || cachedFingerprint !== fingerprint) {
    cachedFingerprint = fingerprint;
    cachedStorage = createFromConfig(config, env);
  }
  return cachedStorage;
}
