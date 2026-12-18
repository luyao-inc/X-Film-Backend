/**
 * Community pictures and film files live as content-addressed blobs on this service.
 * Runtime never hops to an upstream CDN.
 */
import { communityBlobUrl, readCommunityBlob } from './community-blobs.ts';
import { HttpError } from './errors.ts';

export const SHA256 = /^[a-f0-9]{64}$/;

/** SHA-256 named by a blob URL, CDN picture URL, or `pictures/<sha>.<ext>` path. */
export function shaFromMediaRef(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;
  if (SHA256.test(text.toLowerCase())) return text.toLowerCase();
  const blob = /\/(?:library\/)?community\/v1\/blobs\/([a-f0-9]{64})(?:[/?#]|$)/i.exec(text);
  if (blob) return blob[1]!.toLowerCase();
  const picture = /(?:^|\/)(?:picture-|pictures\/)([a-f0-9]{64})(?:\.[a-z0-9]+)?(?:[/?#]|$)/i.exec(text);
  if (picture) return picture[1]!.toLowerCase();
  return null;
}

export function posterSha(payload: Record<string, unknown> | null | undefined): string | null {
  const poster = payload?.poster;
  if (typeof poster === 'string') return shaFromMediaRef(poster);
  if (poster && typeof poster === 'object') {
    const sha = (poster as { sha256?: unknown }).sha256;
    if (typeof sha === 'string' && SHA256.test(sha.toLowerCase())) return sha.toLowerCase();
  }
  return shaFromMediaRef(payload?.cover);
}

export function localMediaUrl(value: unknown): string | null {
  const sha = shaFromMediaRef(value);
  return sha ? communityBlobUrl(sha) : null;
}

export function rewriteTutorialMedia(payload: Record<string, unknown>) {
  const cover = localMediaUrl(payload.cover) ?? (typeof payload.cover === 'string' ? payload.cover : null);
  const pictures = Array.isArray(payload.pictures)
    ? payload.pictures.map((raw) => {
        if (!raw || typeof raw !== 'object') return raw;
        const row = raw as Record<string, unknown>;
        const url = localMediaUrl(row.url) ?? localMediaUrl(row.path) ?? row.url;
        return { ...row, url };
      })
    : [];
  return { cover, pictures };
}

export function filmFilesFromPayload(payload: Record<string, unknown>) {
  const files = Array.isArray(payload.files) ? payload.files : [];
  return files.flatMap((raw) => {
    if (!raw || typeof raw !== 'object') return [];
    const f = raw as Record<string, unknown>;
    const path = typeof f.path === 'string' ? f.path : '';
    const sha256 = typeof f.sha256 === 'string' ? f.sha256.toLowerCase() : '';
    const bytes = typeof f.bytes === 'number' ? f.bytes : typeof f.size === 'number' ? f.size : NaN;
    if (!path || !SHA256.test(sha256) || !Number.isFinite(bytes)) return [];
    return [{ path, bytes, sha256, url: communityBlobUrl(sha256) }];
  });
}

export function sniffContentType(bytes: Buffer): string {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 6 && bytes.subarray(0, 3).toString('ascii') === 'GIF') return 'image/gif';
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  if (bytes.length >= 12 && bytes.subarray(4, 8).toString('ascii') === 'ftyp') return 'video/mp4';
  if (bytes.length >= 4 && bytes.subarray(0, 4).toString('ascii') === 'OggS') return 'audio/ogg';
  if (bytes.length >= 3 && bytes.subarray(0, 3).toString('ascii') === 'ID3') return 'audio/mpeg';
  return 'application/octet-stream';
}

export async function communityBlobResponse(sha: string, fallbackType = 'application/octet-stream') {
  if (!SHA256.test(sha.toLowerCase())) throw new HttpError(400, 'Invalid blob id');
  try {
    const body = await readCommunityBlob(sha);
    const type = sniffContentType(body);
    return new Response(new Uint8Array(body), {
      status: 200,
      headers: {
        'content-type': type === 'application/octet-stream' ? fallbackType : type,
        'cache-control': 'public, max-age=31536000, immutable',
      },
    });
  } catch {
    throw new HttpError(404, 'Blob not found');
  }
}
