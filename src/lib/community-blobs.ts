/**
 * Content-addressed community file blobs in MinIO / local disk.
 * Discover skills and library media are served from here — not from an upstream host at runtime.
 */
import { HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createHash } from 'node:crypto';
import { config } from '../config.ts';
import { putLocalObject, readLocalObject, readObjectBytes } from './s3.ts';

const KEY = (sha: string) => `community/blobs/${sha.toLowerCase()}`;

let client: S3Client | null = null;
if (config.s3.endpoint) {
  client = new S3Client({
    region: config.s3.region,
    endpoint: config.s3.endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.s3.accessKey,
      secretAccessKey: config.s3.secretKey,
    },
  });
}

export function communityBlobKey(sha: string) {
  return KEY(sha);
}

export function communityBlobUrl(sha: string) {
  return `${config.publicUrl}/library/community/v1/blobs/${sha.toLowerCase()}`;
}

export async function hasCommunityBlob(sha: string): Promise<boolean> {
  const key = KEY(sha);
  if (client) {
    try {
      await client.send(new HeadObjectCommand({ Bucket: config.s3.bucket, Key: key }));
      return true;
    } catch {
      return false;
    }
  }
  try {
    await readLocalObject(key);
    return true;
  } catch {
    return false;
  }
}

export async function readCommunityBlob(sha: string): Promise<Buffer> {
  return readObjectBytes(KEY(sha));
}

export async function putCommunityBlob(sha: string, bytes: Buffer, contentType = 'application/octet-stream') {
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== sha.toLowerCase()) throw new Error(`blob sha mismatch: expected ${sha}, got ${digest}`);
  const key = KEY(sha);
  if (client) {
    await client.send(
      new PutObjectCommand({
        Bucket: config.s3.bucket,
        Key: key,
        Body: bytes,
        ContentType: contentType,
      }),
    );
    return;
  }
  await putLocalObject(key, bytes, contentType);
}

/** Import missing blobs from an upstream library host (seed / one-shot only). */
export async function importCommunityBlob(
  sha: string,
  sourceUrl: string,
  opts: { force?: boolean } = {},
): Promise<'stored' | 'exists' | 'failed'> {
  const id = sha.toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(id)) return 'failed';
  if (!opts.force && (await hasCommunityBlob(id))) return 'exists';
  try {
    const res = await fetch(sourceUrl, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) return 'failed';
    const bytes = Buffer.from(await res.arrayBuffer());
    await putCommunityBlob(id, bytes, res.headers.get('content-type') || 'application/octet-stream');
    return 'stored';
  } catch {
    return 'failed';
  }
}
