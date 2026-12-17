import type { ProviderAdapter, RunContext, RunResult } from './types.ts';
import { allowStub, fetchOk, stubAudio, storeBinary, textOf } from './common.ts';

async function image(ctx: RunContext): Promise<RunResult> {
  const prompt = textOf(ctx.args);
  const res = await fetchOk(
    'https://api.openai.com/v1/images/generations',
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${ctx.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: ctx.modelId.includes('gpt-image') ? 'gpt-image-1' : ctx.modelId,
        prompt,
        size: '1024x1024',
      }),
    },
    'OpenAI Image',
  );
  const json = (await res.json()) as {
    data?: Array<{ b64_json?: string; url?: string }>;
  };
  const first = json.data?.[0];
  if (first?.b64_json) {
    const buf = Buffer.from(first.b64_json, 'base64');
    return storeBinary('assets/image/gen.png', buf, 'image/png', {
      provider: 'openai',
      mode: 'live',
      verb: 'image',
      model: ctx.modelId,
    });
  }
  if (first?.url) {
    const img = await fetchOk(first.url, { method: 'GET' }, 'OpenAI image download');
    const buf = Buffer.from(await img.arrayBuffer());
    return storeBinary('assets/image/gen.png', buf, 'image/png', {
      provider: 'openai',
      mode: 'live',
      verb: 'image',
      model: ctx.modelId,
    });
  }
  throw new Error('OpenAI image: empty response');
}

async function asr(ctx: RunContext): Promise<RunResult> {
  const audioUrl = String(ctx.args.url || ctx.args.audioUrl || '');
  if (!audioUrl) throw new Error('OpenAI ASR requires audio url');
  const audioRes = await fetchOk(audioUrl, { method: 'GET' }, 'OpenAI ASR download');
  const blob = await audioRes.blob();
  const form = new FormData();
  form.append('file', blob, 'audio.mp3');
  form.append('model', ctx.modelId || 'whisper-1');
  const res = await fetchOk(
    'https://api.openai.com/v1/audio/transcriptions',
    {
      method: 'POST',
      headers: { authorization: `Bearer ${ctx.apiKey}` },
      body: form,
    },
    'OpenAI ASR',
  );
  const json = (await res.json()) as { text?: string };
  return {
    text: json.text || '',
    receipt: { provider: 'openai', mode: 'live', verb: 'asr', model: ctx.modelId },
  };
}

async function translate(ctx: RunContext): Promise<RunResult> {
  const text = textOf(ctx.args);
  const res = await fetchOk(
    'https://api.openai.com/v1/chat/completions',
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${ctx.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        messages: [
          { role: 'system', content: 'Translate the user text. Reply with translation only.' },
          { role: 'user', content: text },
        ],
      }),
    },
    'OpenAI Translate',
  );
  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return {
    text: json.choices?.[0]?.message?.content || '',
    receipt: { provider: 'openai', mode: 'live', verb: 'translate', model: ctx.modelId },
  };
}

export const openaiAdapter: ProviderAdapter = {
  id: 'openai',
  verbs: ['image', 'asr', 'translate'],
  async run(ctx) {
    try {
      if (ctx.verb === 'image') return image(ctx);
      if (ctx.verb === 'asr') return asr(ctx);
      if (ctx.verb === 'translate') return translate(ctx);
      throw new Error(`OpenAI does not support ${ctx.verb}`);
    } catch (e) {
      if (allowStub() && (ctx.verb === 'tts' || ctx.verb === 'sfx' || ctx.verb === 'music')) {
        return stubAudio('openai', ctx.verb, textOf(ctx.args));
      }
      throw e;
    }
  },
};
