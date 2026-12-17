import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config } from '../config.ts';
import { id } from './crypto.ts';

const localRoot = join(config.root, '.data', 'uploads');

function makeClient(endpoint: string): S3Client {
  return new S3Client({
    region: config.s3.region,
    endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.s3.accessKey,
      secretAccessKey: config.s3.secretKey,
    },
  });
}

/** Internal client (Docker network). */
let client: S3Client | null = null;
/** Client whose endpoint appears in presigned URLs for desktop/host. */
let signClient: S3Client | null = null;

if (config.s3.endpoint) {
  client = makeClient(config.s3.endpoint);
  const signEndpoint = config.s3.signEndpoint || config.s3.endpoint;
  signClient = signEndpoint === config.s3.endpoint ? client : makeClient(signEndpoint);
}

export async function createUpload(path: string, contentType = 'application/octet-stream') {
  const objectKey = `uploads/${id('up')}/${path.replace(/^\/+/, '')}`;
  if (client && signClient) {
    const command = new PutObjectCommand({
      Bucket: config.s3.bucket,
      Key: objectKey,
      ContentType: contentType,
    });
    // Presign with the host-reachable endpoint so desktop can PUT (not http://minio:9000).
    const url = await getSignedUrl(signClient, command, { expiresIn: 15 * 60 });
    const publicUrl = config.s3.publicUrl
      ? `${config.s3.publicUrl}/${objectKey}`
      : `${config.s3.signEndpoint || config.s3.endpoint}/${config.s3.bucket}/${objectKey}`;
    return { id: id('upload'), objectKey, url, headers: { 'content-type': contentType }, publicUrl };
  }

  const localPath = join(localRoot, objectKey);
  await mkdir(dirname(localPath), { recursive: true });
  const putUrl = `${config.publicUrl}/local-upload/${encodeURIComponent(objectKey)}`;
  const getUrl = `${config.publicUrl}/local-files/${encodeURIComponent(objectKey)}`;
  return { id: id('upload'), objectKey, url: putUrl, headers: { 'content-type': contentType }, publicUrl: getUrl };
}

export async function putLocalObject(objectKey: string, body: Buffer, contentType?: string) {
  const localPath = join(localRoot, objectKey);
  await mkdir(dirname(localPath), { recursive: true });
  await writeFile(localPath, body);
  return { contentType: contentType || 'application/octet-stream' };
}

export async function readLocalObject(objectKey: string) {
  return readFile(join(localRoot, objectKey));
}

export function publicUrlFor(objectKey: string) {
  if (config.s3.publicUrl) return `${config.s3.publicUrl}/${objectKey}`;
  if (config.s3.signEndpoint) return `${config.s3.signEndpoint}/${config.s3.bucket}/${objectKey}`;
  if (config.s3.endpoint) return `${config.s3.endpoint}/${config.s3.bucket}/${objectKey}`;
  return `${config.publicUrl}/local-files/${encodeURIComponent(objectKey)}`;
}

/** Read an object the API stored (results/uploads) via internal S3 or local disk. */
export async function readObjectBytes(objectKey: string): Promise<Buffer> {
  if (client) {
    const out = await client.send(
      new GetObjectCommand({ Bucket: config.s3.bucket, Key: objectKey }),
    );
    const bytes = await out.Body?.transformToByteArray();
    if (!bytes) throw new Error(`S3 object empty: ${objectKey}`);
    return Buffer.from(bytes);
  }
  return readLocalObject(objectKey);
}

export async function storeResultBytes(relativePath: string, bytes: Buffer, contentType: string) {
  const objectKey = `results/${id('res')}/${relativePath.replace(/^\/+/, '')}`;
  if (client) {
    await client.send(
      new PutObjectCommand({
        Bucket: config.s3.bucket,
        Key: objectKey,
        Body: bytes,
        ContentType: contentType,
      }),
    );
    return { objectKey, url: publicUrlFor(objectKey) };
  }
  await putLocalObject(objectKey, bytes, contentType);
  return { objectKey, url: publicUrlFor(objectKey) };
}
