import type { ProviderAdapter, RunContext, RunResult } from './types.ts';
import { allowStub, fetchOk, stubAudio, storeAudioMp3, storeBinary, textOf } from './common.ts';

const BASE = 'https://api.elevenlabs.io';

async function tts(ctx: RunContext): Promise<RunResult> {
  const text = textOf(ctx.args);
  const voiceId = String(ctx.args.voiceId || '21m00Tcm4TlvDq8ikWAM');
  const modelMap: Record<string, string> = {
    eleven_v4: 'eleven_multilingual_v2',
    eleven_v4_turbo: 'eleven_turbo_v2_5',
  };
  const model_id = modelMap[ctx.modelId] || ctx.modelId || 'eleven_multilingual_v2';
  const res = await fetchOk(
    `${BASE}/v1/text-to-speech/${encodeURIComponent(voiceId)}`,
    {
      method: 'POST',
      headers: {
        'xi-api-key': ctx.apiKey,
        'content-type': 'application/json',
        accept: 'audio/mpeg',
      },
      body: JSON.stringify({ text, model_id }),
    },
    'ElevenLabs TTS',
  );
  const buf = Buffer.from(await res.arrayBuffer());
  return storeAudioMp3('assets/audio/vo/line.mp3', buf, {
    provider: 'elevenlabs',
    mode: 'live',
    verb: 'tts',
    model: ctx.modelId,
  });
}

async function sfx(ctx: RunContext): Promise<RunResult> {
  const text = textOf(ctx.args);
  const res = await fetchOk(
    `${BASE}/v1/sound-generation`,
    {
      method: 'POST',
      headers: {
        'xi-api-key': ctx.apiKey,
        'content-type': 'application/json',
        accept: 'audio/mpeg',
      },
      body: JSON.stringify({ text, duration_seconds: Number(ctx.args.duration || ctx.args.seconds || 5) }),
    },
    'ElevenLabs SFX',
  );
  const buf = Buffer.from(await res.arrayBuffer());
  return storeAudioMp3('assets/audio/sfx/effect.mp3', buf, {
    provider: 'elevenlabs',
    mode: 'live',
    verb: 'sfx',
    model: ctx.modelId,
  });
}

async function music(ctx: RunContext): Promise<RunResult> {
  const text = textOf(ctx.args);
  const res = await fetchOk(
    `${BASE}/v1/music`,
    {
      method: 'POST',
      headers: {
        'xi-api-key': ctx.apiKey,
        'content-type': 'application/json',
        accept: 'audio/mpeg',
      },
      body: JSON.stringify({ prompt: text, model_id: ctx.modelId }),
    },
    'ElevenLabs Music',
  );
  const buf = Buffer.from(await res.arrayBuffer());
  return storeAudioMp3('assets/audio/music/track.mp3', buf, {
    provider: 'elevenlabs',
    mode: 'live',
    verb: 'music',
    model: ctx.modelId,
  });
}

async function asr(ctx: RunContext): Promise<RunResult> {
  // Prefer uploaded audio URL/path in args; fall back to text acknowledgement.
  const audioUrl = String(ctx.args.url || ctx.args.audioUrl || '');
  if (!audioUrl) {
    return {
      text: '',
      words: [],
      receipt: { provider: 'elevenlabs', mode: 'live', verb: 'asr', note: 'no audio input' },
    };
  }
  const audioRes = await fetchOk(audioUrl, { method: 'GET' }, 'ASR audio download');
  const blob = await audioRes.blob();
  const form = new FormData();
  form.append('file', blob, 'audio.mp3');
  form.append('model_id', ctx.modelId || 'scribe_v2');
  const res = await fetchOk(
    `${BASE}/v1/speech-to-text`,
    { method: 'POST', headers: { 'xi-api-key': ctx.apiKey }, body: form },
    'ElevenLabs ASR',
  );
  const json = (await res.json()) as { text?: string; words?: unknown[] };
  return {
    text: json.text || '',
    words: json.words || [],
    receipt: { provider: 'elevenlabs', mode: 'live', verb: 'asr', model: ctx.modelId },
  };
}

async function sts(ctx: RunContext): Promise<RunResult> {
  const audioUrl = String(ctx.args.url || ctx.args.audioUrl || '');
  const voiceId = String(ctx.args.voiceId || '21m00Tcm4TlvDq8ikWAM');
  if (!audioUrl) throw new Error('ElevenLabs STS requires audio url');
  const audioRes = await fetchOk(audioUrl, { method: 'GET' }, 'STS audio download');
  const bufIn = Buffer.from(await audioRes.arrayBuffer());
  const form = new FormData();
  form.append('audio', new Blob([new Uint8Array(bufIn)]), 'input.mp3');
  form.append('model_id', ctx.modelId || 'eleven_multilingual_sts_v2');
  const res = await fetchOk(
    `${BASE}/v1/speech-to-speech/${encodeURIComponent(voiceId)}`,
    { method: 'POST', headers: { 'xi-api-key': ctx.apiKey }, body: form },
    'ElevenLabs STS',
  );
  const buf = Buffer.from(await res.arrayBuffer());
  const ct = res.headers.get('content-type') || 'audio/mpeg';
  if (ct.includes('wav') || ct.includes('pcm')) {
    return storeBinary('assets/audio/sts/voice.wav', buf, 'audio/wav', {
      provider: 'elevenlabs',
      mode: 'live',
      verb: 'sts',
      model: ctx.modelId,
    });
  }
  return storeAudioMp3('assets/audio/sts/voice.mp3', buf, {
    provider: 'elevenlabs',
    mode: 'live',
    verb: 'sts',
    model: ctx.modelId,
  });
}

export const elevenlabsAdapter: ProviderAdapter = {
  id: 'elevenlabs',
  verbs: ['tts', 'sts', 'music', 'sfx', 'asr'],
  async run(ctx) {
    try {
      switch (ctx.verb) {
        case 'tts':
          return tts(ctx);
        case 'sfx':
          return sfx(ctx);
        case 'music':
          return music(ctx);
        case 'asr':
          return asr(ctx);
        case 'sts':
          return sts(ctx);
        default:
          throw new Error(`ElevenLabs does not support ${ctx.verb}`);
      }
    } catch (e) {
      if (allowStub()) return stubAudio('elevenlabs', ctx.verb, textOf(ctx.args));
      throw e;
    }
  },
};

/** @deprecated use elevenlabsAdapter via router */
export async function runElevenLabsTts(text: string) {
  if (!allowStub() && !process.env.ELEVENLABS_API_KEY) {
    // kept for any legacy callers
  }
  return stubAudio('elevenlabs', 'tts', text);
}
