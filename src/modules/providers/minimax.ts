import type { ProviderAdapter, RunContext, RunResult } from './types.ts';
import { allowStub, fetchOk, stubAudio, storeAudioMp3, textOf } from './common.ts';

type MinimaxTtsResponse = {
  data?: { audio?: string; status?: number };
  base_resp?: { status_code?: number; status_msg?: string };
};

function minimaxChunks(text: string): MinimaxTtsResponse[] {
  try {
    const parsed = JSON.parse(text) as MinimaxTtsResponse | MinimaxTtsResponse[];
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    const chunks: MinimaxTtsResponse[] = [];
    for (const line of text.split(/\r?\n/)) {
      const payload = line.startsWith('data:') ? line.slice(5).trim() : line.trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        chunks.push(JSON.parse(payload) as MinimaxTtsResponse);
      } catch {
        /* SSE comments */
      }
    }
    if (!chunks.length) throw new Error(`MiniMax returned invalid TTS data: ${text.slice(0, 200)}`);
    return chunks;
  }
}

function decodeMinimaxAudio(text: string): Buffer {
  const chunks = minimaxChunks(text);
  for (const chunk of chunks) {
    if (chunk.base_resp && chunk.base_resp.status_code !== 0) {
      throw new Error(chunk.base_resp.status_msg || `MiniMax TTS failed (${chunk.base_resp.status_code})`);
    }
  }
  const final = chunks.find((c) => c.data?.status === 2 && c.data.audio)?.data?.audio;
  const audio = Buffer.from(final ?? chunks[0]?.data?.audio ?? '', 'hex');
  if (!audio.length) throw new Error('MiniMax returned no audio');
  return audio;
}

async function tts(ctx: RunContext): Promise<RunResult> {
  const base = (process.env.MINIMAX_BASE_URL || 'https://api.minimaxi.com').replace(/\/$/, '');
  const voiceId = String(ctx.args.voiceId || process.env.MINIMAX_DEFAULT_VOICE || 'male-qn-qingse');
  const body = {
    model: ctx.modelId || 'speech-2.8-hd',
    text: textOf(ctx.args),
    stream: false,
    output_format: 'hex',
    voice_setting: {
      voice_id: voiceId,
      speed: Number(ctx.args.speed ?? 1) || 1,
      vol: Number(ctx.args.volume ?? 1) || 1,
      pitch: Number(ctx.args.pitch ?? 0) || 0,
    },
    audio_setting: { sample_rate: 32000, format: 'mp3', channel: 1 },
  };
  const res = await fetchOk(
    `${base}/v1/t2a_v2`,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${ctx.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(180_000),
    },
    'MiniMax TTS',
  );
  const audio = decodeMinimaxAudio(await res.text());
  return storeAudioMp3(`assets/audio/vo/minimax.mp3`, audio, {
    provider: 'minimax',
    mode: 'live',
    verb: 'tts',
    model: ctx.modelId,
    voiceId,
  });
}

export const minimaxAdapter: ProviderAdapter = {
  id: 'minimax',
  verbs: ['tts'],
  async run(ctx) {
    try {
      if (ctx.verb === 'tts') return tts(ctx);
      throw new Error(`MiniMax does not support ${ctx.verb}`);
    } catch (e) {
      if (allowStub() && ctx.verb === 'tts') return stubAudio('minimax', 'tts', textOf(ctx.args));
      throw e;
    }
  },
};
