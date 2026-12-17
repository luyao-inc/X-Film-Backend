import type { ProviderAdapter, RunContext, RunResult } from './types.ts';
import { fetchOk, storeBinary, textOf } from './common.ts';

const DEFAULT_BASE = 'https://api.sand.ai';

function sandBase(): string {
  return (process.env.SAND_API_URL || process.env.SANDAI_BASE_URL || DEFAULT_BASE).replace(/\/$/, '');
}

function authHeaders(apiKey: string): Record<string, string> {
  return {
    authorization: `Bearer ${apiKey}`,
    'content-type': 'application/json',
  };
}

async function sleep(ms: number) {
  await new Promise((r) => setTimeout(r, ms));
}

/**
 * Sand AI MAGI-2 — native async video API (POST /v2/generations → poll → output.videoUrl).
 * Optional HTTPS reference images via args.ref / args['input-reference'] / args['first-frame'].
 */
async function video(ctx: RunContext): Promise<RunResult> {
  const prompt = textOf(ctx.args);
  const duration = Math.min(30, Math.max(4, Math.round(Number(ctx.args.duration) || 5)));
  const aspectRatio = String(ctx.args['aspect-ratio'] || ctx.args.aspectRatio || '16:9');
  const refs = [
    ...(ctx.args['first-frame'] ? [String(ctx.args['first-frame'])] : []),
    ...([] as string[]).concat(
      (ctx.args.ref as string | string[] | undefined) ||
        (ctx.args['input-reference'] as string | string[] | undefined) ||
        [],
    ),
  ]
    .map((u) => String(u).trim())
    .filter((u) => /^https:\/\//i.test(u))
    .slice(0, 10);

  const parts: Array<Record<string, unknown>> = [{ type: 'text', text: prompt }];
  for (const url of refs) {
    parts.push({ type: 'reference_image', image: { url } });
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
      const file = await fetchOk(url, { method: 'GET' }, 'Sand video download');
      return storeBinary(
        'assets/video/sand.mp4',
        Buffer.from(await file.arrayBuffer()),
        'video/mp4',
        {
          provider: ctx.provider,
          mode: 'live',
          verb: 'video',
          model: ctx.modelId,
          taskId,
        },
      );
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
