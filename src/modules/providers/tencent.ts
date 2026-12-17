import type { ProviderAdapter, RunContext, RunResult } from './types.ts';
import { allowStub, stubAudio, storeAudioMp3, textOf } from './common.ts';
import { buildTencentTc3Headers } from './sign.ts';

function tencentParts(raw: string): { secretId: string; secretKey: string } {
  const colon = raw.indexOf(':');
  if (colon <= 0 || colon === raw.length - 1) {
    throw new Error('Tencent key must be SecretId:SecretKey');
  }
  return { secretId: raw.slice(0, colon).trim(), secretKey: raw.slice(colon + 1).trim() };
}

async function tts(ctx: RunContext): Promise<RunResult> {
  const { secretId, secretKey } = tencentParts(ctx.apiKey);
  const voiceType = Number(ctx.args.voiceId || process.env.TENCENT_TTS_DEFAULT_VOICE || 101001);
  if (!Number.isInteger(voiceType) || voiceType <= 0) {
    throw new Error('Tencent TTS voiceId must be a positive VoiceType integer (e.g. 101001)');
  }
  const host = 'tts.tencentcloudapi.com';
  const region = process.env.TENCENT_TTS_REGION || 'ap-guangzhou';
  const body = JSON.stringify({
    Text: textOf(ctx.args),
    SessionId: globalThis.crypto.randomUUID(),
    VoiceType: voiceType,
    Codec: 'mp3',
  });
  const headers = buildTencentTc3Headers({
    secretId,
    secretKey,
    host,
    service: 'tts',
    region,
    action: 'TextToVoice',
    version: '2019-08-23',
    body,
  });
  const res = await fetch(`https://${host}`, {
    method: 'POST',
    headers,
    body,
    signal: AbortSignal.timeout(60_000),
  });
  const payload = (await res.json().catch(() => null)) as {
    Response?: { Audio?: string; Error?: { Code?: string; Message?: string } };
  } | null;
  const err = payload?.Response?.Error;
  if (!res.ok || err) {
    throw new Error(err?.Message || `Tencent TTS failed (HTTP ${res.status})`);
  }
  const audio = payload?.Response?.Audio;
  if (!audio) throw new Error('Tencent TTS returned no audio');
  return storeAudioMp3('assets/audio/vo/tencent.mp3', Buffer.from(audio, 'base64'), {
    provider: 'tencent',
    mode: 'live',
    verb: 'tts',
    model: ctx.modelId,
    voiceType,
  });
}

export const tencentAdapter: ProviderAdapter = {
  id: 'tencent',
  verbs: ['tts'],
  async run(ctx) {
    try {
      if (ctx.verb === 'tts') return tts(ctx);
      throw new Error(`Tencent does not support ${ctx.verb}`);
    } catch (e) {
      if (allowStub() && ctx.verb === 'tts') return stubAudio('tencent', 'tts', textOf(ctx.args));
      throw e;
    }
  },
};
