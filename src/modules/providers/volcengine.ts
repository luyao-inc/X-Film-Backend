import type { ProviderAdapter, RunContext, RunResult } from './types.ts';
import { fetchOk, storeBinary, textOf } from './common.ts';

/**
 * Volcengine / Doubao visual APIs — key formats vary by product.
 * Expect platform key as raw token; host defaults to ark.cn-beijing.volces.com.
 */
async function image(ctx: RunContext): Promise<RunResult> {
  const prompt = textOf(ctx.args);
  const endpoint =
    process.env.VOLCENGINE_IMAGE_URL ||
    'https://ark.cn-beijing.volces.com/api/v3/images/generations';
  const res = await fetchOk(
    endpoint,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${ctx.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: ctx.modelId,
        prompt,
        response_format: 'b64_json',
        size: '1024x1024',
      }),
    },
    'Volcengine Image',
  );
  const json = (await res.json()) as { data?: Array<{ b64_json?: string; url?: string }> };
  const first = json.data?.[0];
  if (first?.b64_json) {
    return storeBinary('assets/image/volc.png', Buffer.from(first.b64_json, 'base64'), 'image/png', {
      provider: ctx.provider,
      mode: 'live',
      verb: 'image',
      model: ctx.modelId,
    });
  }
  if (first?.url) {
    const img = await fetchOk(first.url, { method: 'GET' }, 'Volc image download');
    return storeBinary('assets/image/volc.png', Buffer.from(await img.arrayBuffer()), 'image/png', {
      provider: ctx.provider,
      mode: 'live',
      verb: 'image',
      model: ctx.modelId,
    });
  }
  throw new Error('Volcengine image: empty response');
}

async function video(ctx: RunContext): Promise<RunResult> {
  const prompt = textOf(ctx.args);
  const endpoint =
    process.env.VOLCENGINE_VIDEO_URL ||
    'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks';
  const res = await fetchOk(
    endpoint,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${ctx.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: ctx.modelId,
        content: [{ type: 'text', text: prompt }],
      }),
    },
    'Volcengine Video',
  );
  const json = (await res.json()) as { id?: string; data?: { task_id?: string } };
  return {
    taskId: json.id || json.data?.task_id || null,
    receipt: {
      provider: ctx.provider,
      mode: 'live',
      verb: 'video',
      model: ctx.modelId,
      note: 'async task created — poll vendor for result',
    },
  };
}

async function tts(ctx: RunContext): Promise<RunResult> {
  // Doubao speech — minimal OpenAI-compatible style endpoint when configured.
  const endpoint = process.env.DOUBAO_TTS_URL || '';
  if (!endpoint) throw new Error('Doubao/Volc TTS requires DOUBAO_TTS_URL');
  const res = await fetchOk(
    endpoint,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${ctx.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: ctx.modelId,
        input: textOf(ctx.args),
        voice: ctx.args.voiceId || 'zh_female_shuangkuaisisi_moon_bigtts',
      }),
    },
    'Doubao TTS',
  );
  const buf = Buffer.from(await res.arrayBuffer());
  return storeBinary('assets/audio/vo/doubao.mp3', buf, 'audio/mpeg', {
    provider: ctx.provider,
    mode: 'live',
    verb: 'tts',
    model: ctx.modelId,
  });
}

export const volcengineAdapter: ProviderAdapter = {
  id: 'volcengine',
  verbs: ['video', 'image'],
  async run(ctx) {
    if (ctx.verb === 'image') return image(ctx);
    if (ctx.verb === 'video') return video(ctx);
    throw new Error(`Volcengine does not support ${ctx.verb}`);
  },
};

export const doubaoAdapter: ProviderAdapter = {
  id: 'doubao',
  verbs: ['tts', 'asr', 'sfx', 'music'],
  async run(ctx) {
    if (ctx.verb === 'tts') return tts(ctx);
    if (ctx.verb === 'image') return image(ctx);
    if (ctx.verb === 'video') return video(ctx);
    throw new Error(`Doubao cloud adapter for ${ctx.verb} needs endpoint wiring`);
  },
};
