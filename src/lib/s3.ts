import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config } from '../config.ts';
import { id } from './crypto.ts';

const localRoot = join(config.root, '.data', 'uploads');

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

export async function createUpload(path: string, contentType = 'application/octet-stream') {
  const objectKey = `uploads/${id('up')}/${path.replace(/^\/+/, '')}`;
  if (client) {
    const command = new PutObjectCommand({
      Bucket: config.s3.bucket,
      Key: objectKey,
      ContentType: contentType,
    });
    const url = await getSignedUrl(client, command, { expiresIn: 15 * 60 });
    const publicUrl = config.s3.publicUrl
      ? `${config.s3.publicUrl}/${objectKey}`
      : `${config.s3.endpoint}/${config.s3.bucket}/${objectKey}`;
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
  if (config.s3.endpoint) return `${config.s3.endpoint}/${config.s3.bucket}/${objectKey}`;
  return `${config.publicUrl}/local-files/${encodeURIComponent(objectKey)}`;
}

export async function storeResultBytes(relativePath: string, bytes: Buffer, contentType: string) {
  const objectKey = `results/${id('res')}/${relativePath.replace(/^\/+/, '')}`;
  if (client) {
    await client.send(new PutObjectCommand({
      Bucket: config.s3.bucket,
      Key: objectKey,
      Body: bytes,
      ContentType: contentType,
    }));
    return { objectKey, url: publicUrlFor(objectKey) };
  }
  await putLocalObject(objectKey, bytes, contentType);
  return { objectKey, url: publicUrlFor(objectKey) };
}
