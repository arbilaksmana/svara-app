import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import {
  createObjectStorage,
  localStorageRoot,
  storageConfigurationProblem,
  storageObjectKey,
  type ObjectStorage,
  type StorageArea,
} from '../storage.ts';

export interface StorageMigrationResult {
  copied: number;
  skipped: number;
  failed: number;
  bytes: number;
}

async function filesUnder(root: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) files.push(...await filesUnder(path));
    else if (entry.isFile()) files.push(path);
  }
  return files.sort();
}

function objectName(root: string, file: string): string {
  return relative(root, file).split(/[\\/]/u).join('/');
}

function contentTypeFor(area: StorageArea): string {
  return area === 'org-privacy' ? 'application/pdf' : 'application/octet-stream';
}

async function migrateArea(
  storage: ObjectStorage,
  area: StorageArea,
  root: string,
  result: StorageMigrationResult,
): Promise<void> {
  for (const file of await filesUnder(root)) {
    const key = storageObjectKey(area, objectName(root, file));
    try {
      if (await storage.exists(key)) {
        result.skipped += 1;
        continue;
      }
      const body = await readFile(file);
      await storage.put(key, body, { contentType: contentTypeFor(area), overwrite: false });
      result.copied += 1;
      result.bytes += body.length;
    } catch (error) {
      result.failed += 1;
      console.warn(`[storage:migrate] satu berkas gagal disalin: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

/**
 * Migrasi satu kali dari dua direktori lokal legacy ke bucket S3. Idempoten karena key deterministik
 * dan objek yang sudah ada tidak ditimpa; sumber lokal sengaja tidak pernah dihapus.
 */
export async function migrateLocalStorageToS3(env: NodeJS.ProcessEnv = process.env): Promise<StorageMigrationResult> {
  if ((env.STORAGE_DRIVER?.trim() || 'local') !== 's3') {
    throw new Error('storage:migrate memerlukan STORAGE_DRIVER=s3 agar tujuan migrasi tidak ambigu.');
  }
  const problem = storageConfigurationProblem(env);
  if (problem) throw new Error(problem);
  const storage = createObjectStorage(env);
  try {
    const result: StorageMigrationResult = { copied: 0, skipped: 0, failed: 0, bytes: 0 };
    await migrateArea(storage, 'guardian-evidence', localStorageRoot('guardian-evidence', env), result);
    await migrateArea(storage, 'org-privacy', localStorageRoot('org-privacy', env), result);
    return result;
  } finally {
    storage.close?.();
  }
}

if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('/storage-migrate.ts')) {
  migrateLocalStorageToS3()
    .then((result) => {
      console.log(
        `[storage:migrate] copied=${result.copied} skipped=${result.skipped} failed=${result.failed} bytes=${result.bytes}`,
      );
      if (result.failed > 0) process.exitCode = 1;
    })
    .catch((error) => {
      console.error(`[storage:migrate] ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    });
}
