import { storeResultBytes } from '../../lib/s3.ts';
import type { RunResult } from './types.ts';

export function allowStub(): boolean {
  return process.env.XFILM_ALLOW_STUB === '1';
}

export async function storeAudioMp3(
  path: string,
  buf: Buffer,
  receipt: Record<string, unknown>,
): Promise<RunResult> {
  const stored = await storeResultBytes(path, buf, 'audio/mpeg');
  return {
    files: [{ path, url: stored.url, contentType: 'audio/mpeg' }],
    index: [{ src: path, kind: 'audio' }],
    // Desktop Flow reads receipt.src (openfilm makeMedia / receiptOf).
    receipt: { ...receipt, src: path },
  };
}

export async function storeBinary(
  path: string,
  buf: Buffer,
  contentType: string,
  receipt: Record<string, unknown>,
): Promise<RunResult> {
  const stored = await storeResultBytes(path, buf, contentType);
  const kind = contentType.startsWith('video/')
    ? 'video'
    : contentType.startsWith('image/')
      ? 'image'
      : contentType.startsWith('audio/')
        ? 'audio'
        : 'file';
  return {
    files: [{ path, url: stored.url, contentType }],
    index: [{ src: path, kind }],
    // Desktop Flow reads receipt.src (openfilm makeMedia / receiptOf).
    receipt: { ...receipt, src: path },
  };
}

/** Tiny MP3 placeholder for local protocol smoke when stub mode is on. */
export async function stubAudio(provider: string, verb: string, text: string): Promise<RunResult> {
  const stub = Buffer.from(
    'SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4Ljc2LjEwMAAAAAAAAAAAAAAA//tQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWGluZwAAAA8AAAACAAADhAC7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7//////////////////////////////////////////////////////////////////8AAAAATGF2YzU4LjEzAAAAAAAAAAAAAAAAJAAAAAAAAAAAA4Sp2K6WAAAAAAAAAAAAAAAAAAAA//tQxAADwAABpAAAACAAADSAAAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
    'base64',
  );
  return storeAudioMp3(`assets/audio/${provider}/${verb}.mp3`, stub, {
    provider,
    mode: 'stub',
    text: text.slice(0, 200),
  });
}

export async function fetchOk(
  url: string,
  init: RequestInit,
  label: string,
): Promise<Response> {
  const res = await fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(120_000) });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`${label} HTTP ${res.status}: ${body.slice(0, 400)}`);
  }
  return res;
}

export function textOf(args: { text?: string; prompt?: string; query?: string }): string {
  return String(args.text || args.prompt || args.query || 'xfilm').slice(0, 8000);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Finalize DashScope streaming WAV placeholders (RIFF size 0x7fffffbf). */
export function finalizeQwenWav(bytes: Buffer): Buffer | null {
  if (bytes.length < 44 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') {
    return null;
  }
  const riffSize = bytes.readUInt32LE(4);
  let blockAlign = 0;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const id = bytes.toString('ascii', at, at + 4);
    const size = bytes.readUInt32LE(at + 4);
    const start = at + 8;
    if (id === 'data') {
      if (!blockAlign) return null;
      if (riffSize === 0x7fffffbf && size === riffSize - at) {
        const actual = bytes.length - start;
        if (!actual || actual % blockAlign) return null;
        const finalized = Buffer.from(bytes);
        finalized.writeUInt32LE(bytes.length - 8, 4);
        finalized.writeUInt32LE(actual, at + 4);
        return finalized;
      }
      return size > 0 && size % blockAlign === 0 && start + size <= riffSize + 8 && riffSize + 8 <= bytes.length
        ? bytes
        : null;
    }
    if (start + size > bytes.length) return null;
    if (id === 'fmt ' && size >= 16 && bytes.readUInt16LE(start) === 1) {
      blockAlign = bytes.readUInt16LE(start + 12);
    }
    at = start + size + (size & 1);
  }
  return null;
}
