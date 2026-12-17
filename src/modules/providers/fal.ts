import type { ProviderAdapter, RunContext, RunResult } from './types.ts';
import { fetchOk, storeAudioMp3, storeBinary, textOf } from './common.ts';

async function runFal(ctx: RunContext, pathHint: string, contentType: string): Promise<RunResult> {
  const prompt = textOf(ctx.args);
  const model = ctx.modelId;
  const res = await fetchOk(
    `https://fal.run/${model}`,
    {
      method: 'POST',
      headers: {
        authorization: `Key ${ctx.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ prompt }),
    },
    `fal ${ctx.verb}`,
  );
  const json = (await res.json()) as {
    images?: Array<{ url?: string }>;
    image?: { url?: string };
    video?: { url?: string };
    audio?: { url?: string };
    audio_file?: { url?: string };
    url?: string;
  };
  const url =
    json.images?.[0]?.url ||
    json.image?.url ||
    json.video?.url ||
    json.audio?.url ||
    json.audio_file?.url ||
    json.url;
  if (!url) throw new Error('fal: empty media url');
  const media = await fetchOk(url, { method: 'GET' }, 'fal download');
  const buf = Buffer.from(await media.arrayBuffer());
  if (contentType.startsWith('audio/')) {
    return storeAudioMp3(pathHint, buf, {
      provider: 'fal',
      mode: 'live',
      verb: ctx.verb,
      model: ctx.modelId,
    });
  }
  return storeBinary(pathHint, buf, contentType, {
    provider: 'fal',
    mode: 'live',
    verb: ctx.verb,
    model: ctx.modelId,
  });
}

export const falAdapter: ProviderAdapter = {
  id: 'fal',
  verbs: ['image', 'video', 'music', 'sfx'],
  async run(ctx) {
    if (ctx.verb === 'image') return runFal(ctx, 'assets/image/fal.png', 'image/png');
    if (ctx.verb === 'video') return runFal(ctx, 'assets/video/fal.mp4', 'video/mp4');
    if (ctx.verb === 'music' || ctx.verb === 'sfx') {
      return runFal(ctx, `assets/audio/fal/${ctx.verb}.mp3`, 'audio/mpeg');
    }
    throw new Error(`fal does not support ${ctx.verb}`);
  },
};
