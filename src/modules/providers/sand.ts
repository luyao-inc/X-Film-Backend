import type { ProviderAdapter, RunContext, RunResult } from './types.ts';
import { fetchOk, sleep, storeBinary, textOf } from './common.ts';

/** CN keys (platform.sand.ai / sandai.cn) auth on api.sandai.cn; intl keys on api.sand.ai. */
const DEFAULT_BASE = 'https://api.sandai.cn';

function sandBase(): string {
  return (process.env.SAND_API_URL || process.env.SANDAI_BASE_URL || DEFAULT_BASE).replace(/\/$/, '');
}

function authHeaders(apiKey: string): Record<string, string> {
  return {
    authorization: `Bearer ${apiKey}`,
    'content-type': 'application/json',
  };
}

function collectRefPaths(args: Record<string, unknown>): string[] {
  const out: string[] = [];
  const push = (v: unknown) => {
    if (Array.isArray(v)) for (const item of v) push(item);
    else if (typeof v === 'string' && v.trim()) out.push(v.trim());
  };
  push(args['first-frame']);
  push(args.ref);
  push(args['input-reference']);
  return [...new Set(out)].slice(0, 10);
}

function mimeOf(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return 'application/octet-stream';
}

type InputRow = { path?: string; url?: string; bytes?: string | Buffer; base64?: string; upload?: string };

/** Map project path → fetchable bytes or HTTPS URL from run inputs. */
function inputLookup(inputs: unknown[] | undefined): Map<string, InputRow> {
  const map = new Map<string, InputRow>();
  for (const raw of inputs || []) {
    const row = raw as InputRow;
    if (typeof row?.path === 'string' && row.path) map.set(row.path, row);
  }
  return map;
}

function bytesFromInput(hit: InputRow): Buffer | null {
  if (hit.bytes) {
    return Buffer.isBuffer(hit.bytes) ? hit.bytes : Buffer.from(String(hit.bytes), 'base64');
  }
  if (typeof hit.base64 === 'string' && hit.base64) return Buffer.from(hit.base64, 'base64');
  return null;
}

async function uploadSandAsset(
  apiKey: string,
  bytes: Buffer,
  filename: string,
  contentType: string,
): Promise<{ type: string; image: { assetId: string } }> {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(bytes)], { type: contentType }), filename);
  const res = await fetchOk(
    `${sandBase()}/v1/assets`,
    {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(180_000),
    },
    'Sand asset upload',
  );
  const bodyText = await res.text();
  const match = /"id"\s*:\s*"?(\d+)"?/.exec(bodyText);
  let assetId = match?.[1] || '';
  if (!assetId) {
    try {
      const parsed = JSON.parse(bodyText) as { id?: string | number };
      if (parsed?.id != null) assetId = String(parsed.id);
    } catch {
      /* keep empty */
    }
  }
  if (!assetId) throw new Error('Sand asset upload did not return an id');
  return { type: 'reference_image', image: { assetId } };
}

async function imagePart(
  pathOrUrl: string,
  apiKey: string,
  lookup: Map<string, InputRow>,
): Promise<Record<string, unknown>> {
  const raw = pathOrUrl.trim();
  if (/^https:\/\//i.test(raw)) return { type: 'reference_image', image: { url: raw } };
  if (/^asset:\/\//i.test(raw)) {
    const id = raw.slice('asset://'.length);
    if (!/^\d+$/.test(id)) throw new Error('Sand asset id must be a positive decimal integer');
    return { type: 'reference_image', image: { assetId: id } };
  }

  const hit = lookup.get(raw);
  if (hit?.url && /^https:\/\//i.test(hit.url)) {
    return { type: 'reference_image', image: { url: hit.url } };
  }

  let bytes = hit ? bytesFromInput(hit) : null;
  if (!bytes?.length && hit?.url && /^https?:\/\//i.test(hit.url)) {
    // Local MinIO is HTTP — Sand cloud cannot fetch localhost; pull here and re-upload.
    const file = await fetchOk(
      hit.url,
      { method: 'GET', signal: AbortSignal.timeout(120_000) },
      'Sand ref download',
    );
    bytes = Buffer.from(await file.arrayBuffer());
  }
  if (!bytes?.length) {
    throw new Error(
      `Sand reference "${raw}" has no upload bytes/url. Re-run so desktop uploads references to xfilm cloud.`,
    );
  }
  const name = raw.split(/[/\\]/).pop() || 'ref.png';
  return uploadSandAsset(apiKey, bytes, name, mimeOf(raw));
}

/**
 * Sand AI MAGI-2 — native async video API (POST /v2/generations → poll → output.videoUrl).
 * Local/HTTP refs are uploaded to Sand `/v1/assets` (Sand cannot reach localhost MinIO).
 */
async function video(ctx: RunContext): Promise<RunResult> {
  const prompt = textOf(ctx.args);
  const duration = Math.min(30, Math.max(4, Math.round(Number(ctx.args.duration) || 5)));
  const aspectRatio = String(ctx.args['aspect-ratio'] || ctx.args.aspectRatio || '16:9');
  const refs = collectRefPaths(ctx.args as Record<string, unknown>);
  const lookup = inputLookup(ctx.inputs as unknown[] | undefined);

  const parts: Array<Record<string, unknown>> = [{ type: 'text', text: prompt }];
  for (const ref of refs) {
    parts.push(await imagePart(ref, ctx.apiKey, lookup));
  }
  // Also accept inputs listed without args paths (rare).
  if (!refs.length) {
    for (const row of lookup.values()) {
      if (row.path) parts.push(await imagePart(row.path, ctx.apiKey, lookup));
    }
  }

  const base = sandBase();
  const headers = authHeaders(ctx.apiKey);
  const create = await fetchOk(
    `${base}/v2/generations`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: ctx.modelId || 'magi-2',
        parts,
        duration,
        aspectRatio,
        resolution: '1080p',
        generateAudio: true,
      }),
      signal: AbortSignal.timeout(60_000),
    },
    'Sand video create',
  );
  const created = (await create.json()) as { id?: string | number; status?: string };
  const taskId = created.id != null ? String(created.id) : '';
  if (!taskId) throw new Error('Sand did not return a generation id');

  const deadline = Date.now() + 18 * 60_000;
  let state: {
    status?: string;
    output?: { videoUrl?: string };
    error?: { message?: string; code?: string };
  } = created;
  while (Date.now() < deadline) {
    const status = String(state.status || '').toLowerCase();
    if (status === 'succeeded') {
      const url = String(state.output?.videoUrl || '');
      if (!url) throw new Error('Sand succeeded without a video URL');
      const file = await fetchOk(url, { method: 'GET', signal: AbortSignal.timeout(180_000) }, 'Sand video download');
      return storeBinary('assets/video/sand.mp4', Buffer.from(await file.arrayBuffer()), 'video/mp4', {
        provider: ctx.provider,
        mode: 'live',
        verb: 'video',
        model: ctx.modelId,
        taskId,
      });
    }
    if (status === 'failed' || status === 'canceled' || status === 'cancelled') {
      throw new Error(state.error?.message || state.error?.code || `Sand generation ${status}`);
    }
    await sleep(10_000);
    const poll = await fetchOk(
      `${base}/v2/generations/${encodeURIComponent(taskId)}`,
      { method: 'GET', headers: { authorization: headers.authorization } },
      'Sand video poll',
    );
    state = (await poll.json()) as typeof state;
  }
  throw new Error('Sand generation timed out');
}

export const sandAdapter: ProviderAdapter = {
  id: 'sand',
  verbs: ['video'],
  async run(ctx) {
    if (ctx.verb === 'video') return video(ctx);
    throw new Error(`Sand does not support ${ctx.verb}`);
  },
};
