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
    index: [],
    receipt,
  };
}

export async function storeBinary(
  path: string,
  buf: Buffer,
  contentType: string,
  receipt: Record<string, unknown>,
): Promise<RunResult> {
  const stored = await storeResultBytes(path, buf, contentType);
  return {
    files: [{ path, url: stored.url, contentType }],
    index: [],
    receipt,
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
