import { randomUUID } from 'node:crypto';
import { config } from '../../config.ts';
import { readObjectBytes } from '../../lib/s3.ts';
import type { ProviderAdapter, RunContext, RunResult } from './types.ts';
import {
  allowStub,
  fetchOk,
  finalizeQwenWav,
  sleep,
  stubAudio,
  storeAudioMp3,
  storeBinary,
  textOf,
} from './common.ts';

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

async function inworldTts(ctx: RunContext): Promise<RunResult> {
  const base = (process.env.INWORLD_BASE_URL || 'https://api.inworld.ai').replace(/\/$/, '');
  const voiceId = String(ctx.args.voiceId || 'Ashley');
  const res = await fetchOk(
    `${base}/tts/v1/voice`,
    {
      method: 'POST',
      headers: {
        authorization: `Basic ${ctx.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        text: textOf(ctx.args),
        voiceId,
        modelId: ctx.modelId || 'inworld-tts-1.5-max',
        audioConfig: { audioEncoding: 'MP3', sampleRateHertz: 24000 },
      }),
    },
    'Inworld TTS',
  );
  const json = (await res.json()) as { audioContent?: string };
  if (!json.audioContent) throw new Error('Inworld returned no audio');
  return storeAudioMp3('assets/audio/vo/inworld.mp3', Buffer.from(json.audioContent, 'base64'), {
    provider: 'inworld',
    mode: 'live',
    verb: 'tts',
    model: ctx.modelId,
    voiceId,
  });
}

async function inworldVideo(ctx: RunContext): Promise<RunResult> {
  const base = (process.env.INWORLD_BASE_URL || 'https://api.inworld.ai').replace(/\/$/, '');
  const prompt = textOf(ctx.args);
  const apiModel =
    ctx.modelId.includes('/') || ctx.modelId.startsWith('inworld/')
      ? ctx.modelId
      : `inworld/models/${ctx.modelId || 'minimax-h3-turbo'}`;
  const secondsRaw = Number(ctx.args.duration ?? ctx.args.seconds ?? 5);
  const seconds = Math.min(10, Math.max(5, Number.isFinite(secondsRaw) ? Math.round(secondsRaw) : 5));
  const create = await fetchOk(
    `${base}/v1/videos`,
    {
      method: 'POST',
      headers: {
        authorization: `Basic ${ctx.apiKey}`,
        'content-type': 'application/json',
        'idempotency-key': globalThis.crypto.randomUUID(),
      },
      body: JSON.stringify({
        model: apiModel,
        prompt,
        seconds,
        resolution: String(ctx.args.resolution || '768p'),
      }),
      signal: AbortSignal.timeout(60_000),
    },
    'Inworld Video',
  );
  const job = (await create.json()) as {
    id?: string;
    status?: string;
    error?: { message?: string; code?: string };
    output?: { videos?: Array<{ url?: string }> };
  };
  if (!job.id) throw new Error('Inworld did not take the video request');
  const deadline = Date.now() + 18 * 60_000;
  let state = job;
  while (Date.now() < deadline) {
    if (state.status === 'completed') {
      const url = state.output?.videos?.[0]?.url;
      if (!url) throw new Error('Inworld answered without the clip');
      const file = await fetchOk(url, { method: 'GET', signal: AbortSignal.timeout(180_000) }, 'Inworld video download');
      return storeBinary('assets/video/inworld.mp4', Buffer.from(await file.arrayBuffer()), 'video/mp4', {
        provider: 'inworld',
        mode: 'live',
        verb: 'video',
        model: ctx.modelId,
        taskId: job.id,
      });
    }
    if (['failed', 'cancelled'].includes(String(state.status))) {
      throw new Error(state.error?.message || state.error?.code || `Inworld Video ${state.status}`);
    }
    await sleep(5_000);
    const poll = await fetchOk(
      `${base}/v1/videos/${encodeURIComponent(job.id)}`,
      { method: 'GET', headers: { authorization: `Basic ${ctx.apiKey}` } },
      'Inworld Video poll',
    );
    state = (await poll.json()) as typeof state;
  }
  throw new Error('Inworld Video timed out');
}

export const inworldAdapter: ProviderAdapter = withStub({
  id: 'inworld',
  verbs: ['tts', 'video'],
  async run(ctx) {
    if (ctx.verb === 'tts') return inworldTts(ctx);
    if (ctx.verb === 'video') return inworldVideo(ctx);
    throw new Error(`Inworld does not support ${ctx.verb}`);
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

/** Root host for DashScope / Beijing MaaS (no /api/v1 suffix). */
function dashscopeRoot(host: string | null): string {
  if (process.env.DASHSCOPE_BASE_URL) {
    return process.env.DASHSCOPE_BASE_URL.replace(/\/$/, '')
      .replace(/\/compatible-mode\/v1$/i, '')
      .replace(/\/api\/v1$/i, '');
  }
  if (host) return `https://${host}`;
  const workspace =
    process.env.DASHSCOPE_WORKSPACE_ID ||
    process.env.HAPPYWAN_WORKSPACE_ID ||
    process.env.WAN_WORKSPACE_ID ||
    '';
  if (workspace) return `https://${workspace}.cn-beijing.maas.aliyuncs.com`;
  return 'https://dashscope.aliyuncs.com';
}

function dashscopeGenerationUrl(host: string | null): string {
  return `${dashscopeRoot(host)}/api/v1/services/aigc/multimodal-generation/generation`;
}

function dashscopeSpeechUrl(host: string | null): string {
  return `${dashscopeRoot(host)}/api/v1/services/audio/tts/SpeechSynthesizer`;
}

function dashscopeVideoCreateUrl(host: string | null): string {
  return `${dashscopeRoot(host)}/api/v1/services/aigc/video-generation/video-synthesis`;
}

function dashscopeTaskUrl(host: string | null, taskId: string): string {
  return `${dashscopeRoot(host)}/api/v1/tasks/${encodeURIComponent(taskId)}`;
}

function dashscopeMimeOf(pathOrUrl: string): string {
  const lower = pathOrUrl.toLowerCase().split('?')[0] || '';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  return 'application/octet-stream';
}

/** Aliyun cannot fetch localhost / LAN MinIO; those must go through DashScope temp OSS. */
function needsDashscopeTempUpload(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol === 'oss:') return false;
    if (u.protocol === 'data:') return false;
    const h = u.hostname.toLowerCase();
    if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === 'host.docker.internal') return true;
    if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)) return true;
    return false;
  } catch {
    return true;
  }
}

/** Upload bytes to DashScope temporary OSS; returns `oss://…` usable with OssResourceResolve. */
async function dashscopeTempOssUpload(opts: {
  root: string;
  apiKey: string;
  model: string;
  bytes: Buffer;
  filename: string;
  contentType: string;
}): Promise<string> {
  const policyRes = await fetchOk(
    `${opts.root}/api/v1/uploads?action=getPolicy&model=${encodeURIComponent(opts.model)}`,
    {
      method: 'GET',
      headers: { authorization: `Bearer ${opts.apiKey}` },
      signal: AbortSignal.timeout(30_000),
    },
    'DashScope upload policy',
  );
  const policyJson = (await policyRes.json()) as {
    data?: {
      upload_dir?: string;
      upload_host?: string;
      oss_access_key_id?: string;
      signature?: string;
      policy?: string;
      x_oss_object_acl?: string;
      x_oss_forbid_overwrite?: string;
      max_file_size_mb?: number;
    };
  };
  const data = policyJson.data;
  if (!data?.upload_dir || !data.upload_host || !data.oss_access_key_id || !data.signature || !data.policy) {
    throw new Error('DashScope did not grant a temporary upload policy');
  }
  const limitMb = Number(data.max_file_size_mb);
  if (Number.isFinite(limitMb) && limitMb > 0 && opts.bytes.byteLength > limitMb * 1024 * 1024) {
    throw new Error(`Reference exceeds DashScope temporary upload limit (${limitMb} MB)`);
  }
  const safeName = opts.filename.replace(/[^\w.-]+/g, '_').slice(0, 80) || `ref-${randomUUID()}.bin`;
  const object = `${data.upload_dir}/${safeName}`;
  const form = new FormData();
  form.set('OSSAccessKeyId', data.oss_access_key_id);
  form.set('Signature', data.signature);
  form.set('policy', data.policy);
  form.set('x-oss-object-acl', data.x_oss_object_acl || 'private');
  form.set('x-oss-forbid-overwrite', data.x_oss_forbid_overwrite || 'true');
  form.set('key', object);
  form.set('success_action_status', '200');
  form.set('file', new Blob([new Uint8Array(opts.bytes)], { type: opts.contentType }), safeName);
  const uploaded = await fetchOk(
    data.upload_host,
    { method: 'POST', body: form, signal: AbortSignal.timeout(180_000) },
    'DashScope temp OSS upload',
  );
  await uploaded.body?.cancel().catch(() => undefined);
  return `oss://${object}`;
}

/** Map host-facing MinIO public URL → S3 object key (API reads via Docker DNS `minio`). */
function objectKeyFromPublicUrl(url: string): string | null {
  const publicBase = (config.s3.publicUrl || '').replace(/\/$/, '');
  if (publicBase && url.startsWith(`${publicBase}/`)) {
    return decodeURIComponent(url.slice(publicBase.length + 1).split('?')[0] || '');
  }
  try {
    const u = new URL(url);
    // http://127.0.0.1:9020/xfilm/<objectKey>
    const parts = u.pathname.replace(/^\/+/, '').split('/');
    if (parts[0] === config.s3.bucket && parts.length > 1) return parts.slice(1).join('/');
  } catch {
    /* ignore */
  }
  return null;
}

async function resolveHappyWanMediaUrl(opts: {
  root: string;
  apiKey: string;
  model: string;
  url: string;
  pathHint?: string;
  base64?: string;
}): Promise<string> {
  if (!needsDashscopeTempUpload(opts.url) && !opts.base64) return opts.url;

  let bytes: Buffer | null = null;
  if (typeof opts.base64 === 'string' && opts.base64) {
    bytes = Buffer.from(opts.base64, 'base64');
  }
  if (!bytes?.length) {
    const objectKey = objectKeyFromPublicUrl(opts.url);
    if (objectKey) {
      try {
        bytes = await readObjectBytes(objectKey);
      } catch {
        bytes = null;
      }
    }
  }
  if (!bytes?.length) {
    const file = await fetchOk(
      opts.url,
      { method: 'GET', signal: AbortSignal.timeout(120_000) },
      'HappyWan ref download',
    );
    bytes = Buffer.from(await file.arrayBuffer());
  }
  if (!bytes?.length) {
    throw new Error(`HappyWan reference has no bytes for ${opts.pathHint || opts.url}`);
  }
  const name =
    (opts.pathHint || opts.url).split(/[/\\]/).pop()?.split('?')[0] || `ref-${randomUUID()}.png`;
  return dashscopeTempOssUpload({
    root: opts.root,
    apiKey: opts.apiKey,
    model: opts.model,
    bytes,
    filename: name,
    contentType: dashscopeMimeOf(name),
  });
}

/** DashScope native size uses `width*height` (not `x`). */
function dashscopeImageSize(args: Record<string, unknown>): string | undefined {
  const raw = String(args.size || args.resolution || '').trim();
  if (/^\d+\*\d+$/.test(raw)) return raw;
  if (/^\d+x\d+$/i.test(raw)) return raw.replace(/x/i, '*');
  const ratio = String(args.ratio || args.aspect || '16:9').replace(/\s/g, '');
  const map: Record<string, string> = {
    '16:9': '1664*928',
    '9:16': '928*1664',
    '1:1': '1328*1328',
    '4:3': '1472*1104',
    '3:4': '1104*1472',
  };
  return map[ratio];
}

function imageUrlFromDashscope(json: Record<string, unknown>): string | null {
  const output = json.output as Record<string, unknown> | undefined;
  const choices = output?.choices as Array<{ message?: { content?: unknown } }> | undefined;
  const content = choices?.[0]?.message?.content;
  if (Array.isArray(content)) {
    for (const part of content) {
      if (part && typeof part === 'object' && typeof (part as { image?: string }).image === 'string') {
        return (part as { image: string }).image;
      }
    }
  }
  const results = output?.results as Array<{ url?: string }> | undefined;
  if (typeof results?.[0]?.url === 'string') return results[0].url;
  if (typeof output?.image === 'string') return output.image as string;
  return null;
}

async function dashscopeImage(ctx: {
  apiKey: string;
  modelId: string;
  args: Record<string, unknown>;
  inputs?: unknown[];
}) {
  const { host, key } = parseDashscopeCreds(ctx.apiKey);
  const endpoint = dashscopeGenerationUrl(host);
  const prompt = textOf(ctx.args);
  const size = dashscopeImageSize(ctx.args);
  const content: Array<Record<string, string>> = [];
  // Optional reference images (Flow / canvas image-to-image).
  for (const input of Array.isArray(ctx.inputs) ? ctx.inputs : []) {
    const row = input as { url?: string; path?: string };
    if (typeof row?.url === 'string' && row.url) content.push({ image: row.url });
  }
  for (const keyName of ['ref', 'image', 'input-reference'] as const) {
    const v = ctx.args[keyName];
    const urls = Array.isArray(v) ? v : v ? [v] : [];
    for (const u of urls) if (typeof u === 'string' && /^https?:\/\//i.test(u)) content.push({ image: u });
  }
  content.push({ text: prompt });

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
        input: { messages: [{ role: 'user', content }] },
        parameters: {
          ...(size ? { size } : {}),
          n: 1,
        },
      }),
      signal: AbortSignal.timeout(180_000),
    },
    'DashScope Image',
  );
  const json = (await res.json()) as Record<string, unknown>;
  const imageUrl = imageUrlFromDashscope(json);
  if (!imageUrl) {
    throw new Error(`DashScope Image returned no image URL: ${JSON.stringify(json).slice(0, 400)}`);
  }
  const file = await fetchOk(imageUrl, { method: 'GET', signal: AbortSignal.timeout(120_000) }, 'DashScope Image download');
  const buf = Buffer.from(await file.arrayBuffer());
  const contentType = file.headers.get('content-type') || 'image/png';
  const ext = contentType.includes('jpeg') || contentType.includes('jpg') ? 'jpg' : contentType.includes('webp') ? 'webp' : 'png';
  return storeBinary(`assets/image/dashscope/${ctx.modelId}.${ext}`, buf, contentType, {
    provider: 'dashscope',
    mode: 'live',
    verb: 'image',
    model: ctx.modelId,
    host: host || 'dashscope.aliyuncs.com',
    size: size || null,
  });
}

async function dashscopeTts(ctx: RunContext): Promise<RunResult> {
  const { host, key } = parseDashscopeCreds(ctx.apiKey);
  const voice = String(ctx.args.voiceId || process.env.COSYVOICE_DEFAULT_VOICE || '').trim();
  if (!voice) {
    throw new Error(
      'CosyVoice requires voiceId (复刻/设计得到的 voice_id；可设 COSYVOICE_DEFAULT_VOICE)',
    );
  }
  const rateRaw = Number(ctx.args.speed ?? ctx.args.rate);
  const rate = Number.isFinite(rateRaw) ? Math.min(2, Math.max(0.5, rateRaw)) : undefined;
  const res = await fetchOk(
    dashscopeSpeechUrl(host),
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: ctx.modelId || 'cosyvoice-v3.5-plus',
        input: {
          text: textOf(ctx.args),
          voice,
          format: 'mp3',
          sample_rate: 24000,
          ...(rate != null ? { rate } : {}),
        },
      }),
      signal: AbortSignal.timeout(180_000),
    },
    'DashScope CosyVoice',
  );
  const result = (await res.json()) as {
    code?: string | number;
    message?: string;
    output?: { audio?: { url?: string; data?: string } };
  };
  if (result.code != null && String(result.code) !== '0' && result.message) {
    throw new Error(result.message);
  }
  const data = result.output?.audio?.data?.trim();
  if (data) {
    return storeAudioMp3('assets/audio/vo/cosyvoice.mp3', Buffer.from(data, 'base64'), {
      provider: 'dashscope',
      mode: 'live',
      verb: 'tts',
      model: ctx.modelId,
      voice,
    });
  }
  const url = result.output?.audio?.url?.trim();
  if (!url) throw new Error('CosyVoice returned no audio');
  const file = await fetchOk(url, { method: 'GET', signal: AbortSignal.timeout(120_000) }, 'CosyVoice download');
  return storeAudioMp3('assets/audio/vo/cosyvoice.mp3', Buffer.from(await file.arrayBuffer()), {
    provider: 'dashscope',
    mode: 'live',
    verb: 'tts',
    model: ctx.modelId,
    voice,
  });
}

async function dashscopeQwenAudio(ctx: RunContext): Promise<RunResult> {
  const { host, key } = parseDashscopeCreds(ctx.apiKey);
  const prompt = textOf(ctx.args);
  const sec = Number(ctx.args.duration ?? ctx.args.seconds);
  const asked =
    Number.isFinite(sec) && sec > 0
      ? `${prompt}\n\nAim for a total length of ${Math.min(120, Math.round(sec))} seconds.`
      : prompt;
  const model = ctx.modelId || 'qwen-audio-3.1-tts-next';
  const res = await fetchOk(
    dashscopeSpeechUrl(host),
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model,
        input: { text_prompt: asked.slice(0, 3000), format: 'wav' },
      }),
      signal: AbortSignal.timeout(180_000),
    },
    'DashScope Qwen Audio',
  );
  const body = (await res.json()) as { output?: { audio?: { url?: string } }; code?: string; message?: string };
  if (body.code && body.message) throw new Error(body.message);
  const url = body.output?.audio?.url;
  if (!url) throw new Error('DashScope Qwen Audio returned no URL');
  const file = await fetchOk(url, { method: 'GET', signal: AbortSignal.timeout(120_000) }, 'Qwen Audio download');
  const raw = Buffer.from(await file.arrayBuffer());
  const bytes = finalizeQwenWav(raw) || raw;
  const folder = ctx.verb === 'sfx' ? 'sfx' : 'music';
  return storeBinary(`assets/audio/${folder}/dashscope.wav`, bytes, 'audio/wav', {
    provider: 'dashscope',
    mode: 'live',
    verb: ctx.verb,
    model,
  });
}

async function dashscopeVideo(ctx: RunContext): Promise<RunResult> {
  const { host, key } = parseDashscopeCreds(ctx.apiKey);
  const root = dashscopeRoot(host);
  const authHeaders = {
    authorization: `Bearer ${key}`,
    'content-type': 'application/json',
  };
  const durationRaw = Number(ctx.args.duration ?? ctx.args.seconds ?? 5);
  const duration = Math.min(45, Math.max(1, Number.isFinite(durationRaw) ? Math.round(durationRaw) : 5));
  const resolution = String(ctx.args.resolution || '720p').toUpperCase().replace(/P$/, 'P');
  const resLabel = ['480P', '720P', '1080P'].includes(resolution) ? resolution : '720P';
  const model = ctx.modelId || 'happywan';
  const rawMedia: Array<{ type: string; url: string; pathHint?: string; base64?: string }> = [];
  for (const input of Array.isArray(ctx.inputs) ? ctx.inputs : []) {
    const row = input as { url?: string; type?: string; path?: string; base64?: string };
    if (typeof row?.url === 'string' && row.url) {
      rawMedia.push({
        type: row.type || 'reference_image',
        url: row.url,
        pathHint: row.path,
        base64: row.base64,
      });
    } else if (typeof row?.base64 === 'string' && row.base64) {
      rawMedia.push({
        type: row.type || 'reference_image',
        url: 'data:application/octet-stream;base64,',
        pathHint: row.path,
        base64: row.base64,
      });
    }
  }
  for (const keyName of ['ref', 'image', 'input-reference'] as const) {
    const v = ctx.args[keyName];
    const urls = Array.isArray(v) ? v : v ? [v] : [];
    for (const u of urls) {
      if (typeof u === 'string' && /^https?:\/\//i.test(u)) {
        rawMedia.push({ type: 'reference_image', url: u });
      }
    }
  }
  const media: Array<{ type: string; url: string }> = [];
  for (const item of rawMedia) {
    const resolved = await resolveHappyWanMediaUrl({
      root,
      apiKey: key,
      model,
      url: item.url,
      pathHint: item.pathHint,
      base64: item.base64,
    });
    media.push({ type: item.type, url: resolved });
  }
  const parameters: Record<string, unknown> = {
    duration,
    resolution: resLabel,
    ratio: String(ctx.args.ratio || ctx.args.aspect || '16:9'),
    audio: ctx.args.audio !== false,
  };
  if (media.length) {
    const hasFrames = media.some((m) => m.type === 'first_frame' || m.type === 'last_frame');
    parameters.reference_task_type = hasFrames ? 'auto' : 'reference';
  }
  const useOss = media.some((m) => m.url.startsWith('oss://'));
  const create = await fetchOk(
    dashscopeVideoCreateUrl(host),
    {
      method: 'POST',
      headers: {
        ...authHeaders,
        'X-DashScope-Async': 'enable',
        ...(useOss ? { 'X-DashScope-OssResourceResolve': 'enable' } : {}),
      },
      body: JSON.stringify({
        model,
        input: { prompt: textOf(ctx.args), ...(media.length ? { media } : {}) },
        parameters,
      }),
      signal: AbortSignal.timeout(60_000),
    },
    'DashScope HappyWan',
  );
  const created = (await create.json()) as Record<string, unknown>;
  let output =
    created.output && typeof created.output === 'object'
      ? (created.output as Record<string, unknown>)
      : created;
  const taskId = String(output.task_id ?? created.task_id ?? '');
  if (!taskId) throw new Error('HappyWan did not return a task id');

  const deadline = Date.now() + 18 * 60_000;
  while (Date.now() < deadline) {
    const status = String(output.task_status ?? '').toUpperCase();
    if (status === 'SUCCEEDED') {
      const url = String(output.video_url ?? '');
      if (!url) throw new Error('HappyWan succeeded without video_url');
      const file = await fetchOk(url, { method: 'GET', signal: AbortSignal.timeout(180_000) }, 'HappyWan download');
      return storeBinary('assets/video/happywan.mp4', Buffer.from(await file.arrayBuffer()), 'video/mp4', {
        provider: 'dashscope',
        mode: 'live',
        verb: 'video',
        model: ctx.modelId,
        taskId,
      });
    }
    if (['FAILED', 'CANCELED', 'CANCELLED', 'UNKNOWN'].includes(status)) {
      throw new Error(String(output.message ?? output.code ?? `HappyWan ${status || 'failed'}`));
    }
    await sleep(15_000);
    const polled = await fetchOk(
      dashscopeTaskUrl(host, taskId),
      { method: 'GET', headers: authHeaders },
      'HappyWan poll',
    );
    const json = (await polled.json()) as Record<string, unknown>;
    output =
      json.output && typeof json.output === 'object' ? (json.output as Record<string, unknown>) : json;
  }
  throw new Error('HappyWan generation timed out');
}

export const dashscopeAdapter: ProviderAdapter = withStub({
  id: 'dashscope',
  verbs: ['asr', 'music', 'sfx', 'image', 'tts', 'video'],
  async run(ctx) {
    const { host, key } = parseDashscopeCreds(ctx.apiKey);
    const endpoint = dashscopeGenerationUrl(host);
    if (ctx.verb === 'image') return dashscopeImage(ctx);
    if (ctx.verb === 'tts') return dashscopeTts(ctx);
    if (ctx.verb === 'video') return dashscopeVideo(ctx);
    if (ctx.verb === 'music' || ctx.verb === 'sfx') return dashscopeQwenAudio(ctx);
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
    throw new Error(`DashScope does not support ${ctx.verb}`);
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
