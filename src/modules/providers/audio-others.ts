import type { ProviderAdapter, RunContext, RunResult } from './types.ts';
import { allowStub, fetchOk, stubAudio, storeAudioMp3, textOf } from './common.ts';

async function openAiStyleTts(
  ctx: RunContext,
  baseUrl: string,
  authHeader: Record<string, string>,
  label: string,
): Promise<RunResult> {
  const res = await fetchOk(
    `${baseUrl.replace(/\/$/, '')}/audio/speech`,
    {
      method: 'POST',
      headers: { ...authHeader, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: ctx.modelId,
        input: textOf(ctx.args),
        voice: ctx.args.voiceId || 'alloy',
      }),
    },
    label,
  );
  const buf = Buffer.from(await res.arrayBuffer());
  return storeAudioMp3(`assets/audio/vo/${ctx.provider}.mp3`, buf, {
    provider: ctx.provider,
    mode: 'live',
    verb: 'tts',
    model: ctx.modelId,
  });
}

async function openAiStyleAsr(
  ctx: RunContext,
  baseUrl: string,
  authHeader: Record<string, string>,
  label: string,
): Promise<RunResult> {
  const audioUrl = String(ctx.args.url || ctx.args.audioUrl || '');
  if (!audioUrl) throw new Error(`${label} requires audio url`);
  const audioRes = await fetchOk(audioUrl, { method: 'GET' }, `${label} download`);
  const form = new FormData();
  form.append('file', await audioRes.blob(), 'audio.mp3');
  form.append('model', ctx.modelId);
  const res = await fetchOk(
    `${baseUrl.replace(/\/$/, '')}/audio/transcriptions`,
    { method: 'POST', headers: authHeader, body: form },
    label,
  );
  const json = (await res.json()) as { text?: string };
  return {
    text: json.text || '',
    receipt: { provider: ctx.provider, mode: 'live', verb: 'asr', model: ctx.modelId },
  };
}

function withStub(adapter: ProviderAdapter): ProviderAdapter {
  return {
    ...adapter,
    async run(ctx) {
      try {
        return await adapter.run(ctx);
      } catch (e) {
        if (allowStub() && (ctx.verb === 'tts' || ctx.verb === 'sfx' || ctx.verb === 'music')) {
          return stubAudio(ctx.provider, ctx.verb, textOf(ctx.args));
        }
        throw e;
      }
    },
  };
}

export const inworldAdapter: ProviderAdapter = withStub({
  id: 'inworld',
  verbs: ['tts', 'video'],
  async run(ctx) {
    if (ctx.verb !== 'tts') throw new Error(`Inworld cloud adapter for ${ctx.verb} not wired`);
    const res = await fetchOk(
      'https://api.inworld.ai/tts/v1/voice',
      {
        method: 'POST',
        headers: {
          authorization: `Basic ${ctx.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          text: textOf(ctx.args),
          voiceId: ctx.args.voiceId || 'Ashley',
          modelId: ctx.modelId,
        }),
      },
      'Inworld TTS',
    );
    const buf = Buffer.from(await res.arrayBuffer());
    return storeAudioMp3('assets/audio/vo/inworld.mp3', buf, {
      provider: 'inworld',
      mode: 'live',
      verb: 'tts',
      model: ctx.modelId,
    });
  },
});

export const cartesiaAdapter: ProviderAdapter = withStub({
  id: 'cartesia',
  verbs: ['tts'],
  async run(ctx) {
    const res = await fetchOk(
      'https://api.cartesia.ai/tts/bytes',
      {
        method: 'POST',
        headers: {
          'X-API-Key': ctx.apiKey,
          'Cartesia-Version': '2024-06-10',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model_id: ctx.modelId || 'sonic-english',
          transcript: textOf(ctx.args),
          voice: { mode: 'id', id: ctx.args.voiceId || 'a0e99841-438c-4a64-b679-ae501e7d6091' },
          output_format: { container: 'mp3', encoding: 'mp3', sample_rate: 44100 },
        }),
      },
      'Cartesia TTS',
    );
    const buf = Buffer.from(await res.arrayBuffer());
    return storeAudioMp3('assets/audio/vo/cartesia.mp3', buf, {
      provider: 'cartesia',
      mode: 'live',
      verb: 'tts',
      model: ctx.modelId,
    });
  },
});

export const groqAdapter: ProviderAdapter = withStub({
  id: 'groq',
  verbs: ['tts', 'asr'],
  async run(ctx) {
    const auth = { authorization: `Bearer ${ctx.apiKey}` };
    if (ctx.verb === 'tts') return openAiStyleTts(ctx, 'https://api.groq.com/openai/v1', auth, 'Groq TTS');
    if (ctx.verb === 'asr') return openAiStyleAsr(ctx, 'https://api.groq.com/openai/v1', auth, 'Groq ASR');
    throw new Error(`Groq does not support ${ctx.verb}`);
  },
});

export const azureAdapter: ProviderAdapter = withStub({
  id: 'azure',
  verbs: ['tts'],
  async run(ctx) {
    // Platform key format: region:key
    const [region, key] = ctx.apiKey.includes(':')
      ? [ctx.apiKey.slice(0, ctx.apiKey.indexOf(':')), ctx.apiKey.slice(ctx.apiKey.indexOf(':') + 1)]
      : [process.env.AZURE_SPEECH_REGION || 'eastus', ctx.apiKey];
    const voice = String(ctx.args.voiceId || 'en-US-JennyNeural');
    const ssml = `<speak version='1.0' xml:lang='en-US'><voice name='${voice}'>${escapeXml(textOf(ctx.args))}</voice></speak>`;
    const res = await fetchOk(
      `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`,
      {
        method: 'POST',
        headers: {
          'Ocp-Apim-Subscription-Key': key,
          'Content-Type': 'application/ssml+xml',
          'X-Microsoft-OutputFormat': 'audio-16khz-128kbitrate-mono-mp3',
        },
        body: ssml,
      },
      'Azure TTS',
    );
    const buf = Buffer.from(await res.arrayBuffer());
    return storeAudioMp3('assets/audio/vo/azure.mp3', buf, {
      provider: 'azure',
      mode: 'live',
      verb: 'tts',
      model: ctx.modelId,
    });
  },
});

function escapeXml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Desktop stores DashScope as bare key or `hostname:key`. */
function parseDashscopeCreds(raw: string): { host: string | null; key: string } {
  const colon = raw.indexOf(':');
  if (colon <= 0) return { host: null, key: raw };
  const host = raw.slice(0, colon).trim();
  const key = raw.slice(colon + 1).trim();
  if (!host || !key) return { host: null, key: raw };
  return { host, key };
}

function dashscopeGenerationUrl(host: string | null): string {
  if (process.env.DASHSCOPE_BASE_URL) {
    return `${process.env.DASHSCOPE_BASE_URL.replace(/\/$/, '')}/multimodal-generation/generation`;
  }
  const baseHost = host || 'dashscope.aliyuncs.com';
  return `https://${baseHost}/api/v1/services/aigc/multimodal-generation/generation`;
}

export const dashscopeAdapter: ProviderAdapter = withStub({
  id: 'dashscope',
  verbs: ['asr', 'music', 'sfx'],
  async run(ctx) {
    const { host, key } = parseDashscopeCreds(ctx.apiKey);
    const endpoint = dashscopeGenerationUrl(host);
    if (ctx.verb === 'asr') {
      const audioUrl = String(ctx.args.url || ctx.args.audioUrl || '');
      if (!audioUrl) throw new Error('DashScope ASR requires audio url');
      const res = await fetchOk(
        endpoint,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${key}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model: ctx.modelId,
            input: { messages: [{ role: 'user', content: [{ audio: audioUrl }] }] },
          }),
        },
        'DashScope ASR',
      );
      const json = (await res.json()) as { output?: { text?: string }; text?: string };
      return {
        text: json.output?.text || json.text || '',
        receipt: {
          provider: 'dashscope',
          mode: 'live',
          verb: 'asr',
          model: ctx.modelId,
          host: host || 'dashscope.aliyuncs.com',
        },
      };
    }
    throw new Error(`DashScope ${ctx.verb} endpoint needs product-specific wiring`);
  },
});

export const mimoAdapter: ProviderAdapter = withStub({
  id: 'mimo',
  verbs: ['tts', 'asr'],
  async run(ctx) {
    const base = process.env.MIMO_BASE_URL || 'https://api.xiaomimimo.com/v1';
    const auth = { authorization: `Bearer ${ctx.apiKey}` };
    if (ctx.verb === 'tts') return openAiStyleTts(ctx, base, auth, 'MiMo TTS');
    if (ctx.verb === 'asr') return openAiStyleAsr(ctx, base, auth, 'MiMo ASR');
    throw new Error(`MiMo does not support ${ctx.verb}`);
  },
});

export const openrouterAdapter: ProviderAdapter = {
  id: 'openrouter',
  verbs: ['image', 'video'],
  async run(ctx) {
    if (ctx.verb === 'image') {
      const res = await fetchOk(
        'https://openrouter.ai/api/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${ctx.apiKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model: ctx.modelId,
            messages: [{ role: 'user', content: textOf(ctx.args) }],
            modalities: ['image', 'text'],
          }),
        },
        'OpenRouter Image',
      );
      const json = (await res.json()) as Record<string, unknown>;
      return {
        raw: json,
        receipt: { provider: 'openrouter', mode: 'live', verb: 'image', model: ctx.modelId },
      };
    }
    throw new Error(`OpenRouter ${ctx.verb} not fully wired for binary store yet`);
  },
};
