import type { ProviderAdapter, RunContext, RunResult } from './types.ts';
import { allowStub, fetchOk, stubAudio, storeAudioMp3, storeBinary, textOf } from './common.ts';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';

async function image(ctx: RunContext): Promise<RunResult> {
  const prompt = textOf(ctx.args);
  const model = ctx.modelId || 'gemini-2.0-flash-preview-image-generation';
  const res = await fetchOk(
    `${BASE}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(ctx.apiKey)}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
      }),
    },
    'Google Image',
  );
  const json = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> } }>;
  };
  const part = json.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!part?.inlineData?.data) throw new Error('Google image: empty response');
  const buf = Buffer.from(part.inlineData.data, 'base64');
  const ct = part.inlineData.mimeType || 'image/png';
  return storeBinary('assets/image/gen.png', buf, ct, {
    provider: 'google',
    mode: 'live',
    verb: 'image',
    model: ctx.modelId,
  });
}

async function tts(ctx: RunContext): Promise<RunResult> {
  const text = textOf(ctx.args);
  const model = ctx.modelId || 'gemini-2.5-flash-preview-tts';
  const res = await fetchOk(
    `${BASE}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(ctx.apiKey)}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } },
          },
        },
      }),
    },
    'Google TTS',
  );
  const json = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: string } }> } }>;
  };
  const data = json.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!data) throw new Error('Google TTS: empty audio');
  const buf = Buffer.from(data, 'base64');
  return storeAudioMp3('assets/audio/vo/line.mp3', buf, {
    provider: 'google',
    mode: 'live',
    verb: 'tts',
    model: ctx.modelId,
  });
}

async function asr(ctx: RunContext): Promise<RunResult> {
  const audioUrl = String(ctx.args.url || ctx.args.audioUrl || '');
  if (!audioUrl) throw new Error('Google ASR requires audio url');
  const audioRes = await fetchOk(audioUrl, { method: 'GET' }, 'Google ASR download');
  const b64 = Buffer.from(await audioRes.arrayBuffer()).toString('base64');
  const model = ctx.modelId || 'gemini-2.0-flash';
  const res = await fetchOk(
    `${BASE}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(ctx.apiKey)}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: 'Transcribe this audio. Reply with transcript only.' },
              { inlineData: { mimeType: 'audio/mpeg', data: b64 } },
            ],
          },
        ],
      }),
    },
    'Google ASR',
  );
  const json = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  return {
    text: json.candidates?.[0]?.content?.parts?.[0]?.text || '',
    receipt: { provider: 'google', mode: 'live', verb: 'asr', model: ctx.modelId },
  };
}

async function translate(ctx: RunContext): Promise<RunResult> {
  const text = textOf(ctx.args);
  const model = ctx.modelId || 'gemini-2.0-flash';
  const res = await fetchOk(
    `${BASE}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(ctx.apiKey)}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `Translate:\n${text}` }] }],
      }),
    },
    'Google Translate',
  );
  const json = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  return {
    text: json.candidates?.[0]?.content?.parts?.[0]?.text || '',
    receipt: { provider: 'google', mode: 'live', verb: 'translate', model: ctx.modelId },
  };
}

export const googleAdapter: ProviderAdapter = {
  id: 'google',
  verbs: ['tts', 'image', 'asr', 'translate', 'video'],
  async run(ctx) {
    try {
      if (ctx.verb === 'image') return image(ctx);
      if (ctx.verb === 'tts') return tts(ctx);
      if (ctx.verb === 'asr') return asr(ctx);
      if (ctx.verb === 'translate') return translate(ctx);
      if (ctx.verb === 'video') {
        throw new Error('Google video generation is not wired in cloud yet');
      }
      throw new Error(`Google does not support ${ctx.verb}`);
    } catch (e) {
      if (allowStub() && ctx.verb === 'tts') return stubAudio('google', 'tts', textOf(ctx.args));
      throw e;
    }
  },
};
