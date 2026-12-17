import type { ProviderAdapter, RunContext, RunResult } from './types.ts';
import { fetchOk, sleep, storeAudioMp3, storeBinary, textOf } from './common.ts';
import { signVolcOpenApiRequest } from './sign.ts';

const ARK_ROOT = () =>
  (process.env.VOLCENGINE_ARK_BASE_URL || 'https://ark.cn-beijing.volces.com/api/v3').replace(/\/$/, '');

const SPEECH = () =>
  (process.env.DOUBAO_SPEECH_BASE_URL || 'https://openspeech.bytedance.com').replace(/\/$/, '');

/**
 * Volcengine / Doubao visual + audio APIs.
 * - Ark Bearer (platform key): image / video / Seed Audio
 * - GenSongV4: GENSONG_ACCESS_KEY_ID+SECRET, or key `gensong:AK:SK`, or `AK…:SK`
 * - Doubao Speech (doubao provider key): TTS / Seed-Audio music·sfx / ASR flash
 */

async function image(ctx: RunContext): Promise<RunResult> {
  const prompt = textOf(ctx.args);
  const endpoint = process.env.VOLCENGINE_IMAGE_URL || `${ARK_ROOT()}/images/generations`;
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
        size: String(ctx.args.size || '1024x1024'),
        watermark: false,
      }),
      signal: AbortSignal.timeout(180_000),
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
  const tasksUrl = process.env.VOLCENGINE_VIDEO_URL || `${ARK_ROOT()}/contents/generations/tasks`;
  const auth = { authorization: `Bearer ${ctx.apiKey}` };
  const create = await fetchOk(
    tasksUrl,
    {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: ctx.modelId,
        content: [{ type: 'text', text: prompt }],
        generate_audio: true,
        watermark: false,
      }),
      signal: AbortSignal.timeout(60_000),
    },
    'Volcengine Video',
  );
  const created = (await create.json()) as {
    id?: string;
    data?: { task_id?: string };
    status?: string;
    content?: { video_url?: string };
    error?: { message?: string; code?: string };
  };
  const id = created.id || created.data?.task_id;
  if (!id) throw new Error('Volcengine Video did not return a task id');

  const deadline = Date.now() + 18 * 60_000;
  let state = created;
  while (Date.now() < deadline) {
    if (state.status === 'succeeded') {
      const url = state.content?.video_url;
      if (!url) throw new Error('Volcengine Video succeeded without video_url');
      const file = await fetchOk(url, { method: 'GET', signal: AbortSignal.timeout(180_000) }, 'Volc video download');
      const buf = Buffer.from(await file.arrayBuffer());
      return storeBinary('assets/video/volc.mp4', buf, 'video/mp4', {
        provider: ctx.provider,
        mode: 'live',
        verb: 'video',
        model: ctx.modelId,
        taskId: id,
      });
    }
    if (['failed', 'expired', 'cancelled'].includes(String(state.status))) {
      throw new Error(
        state.error?.message || state.error?.code || `Volcengine Video ${state.status}`,
      );
    }
    await sleep(5_000);
    const poll = await fetchOk(
      `${tasksUrl}/${encodeURIComponent(id)}`,
      { method: 'GET', headers: auth },
      'Volcengine Video poll',
    );
    state = (await poll.json()) as typeof state;
  }
  throw new Error('Volcengine Video timed out');
}

function record(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function seedAudioUrl(payload: unknown): string {
  const root = record(payload);
  const data = record(root?.data) ?? root;
  const content = record(data?.content) ?? record(root?.content) ?? data;
  const audios = content?.audios;
  if (Array.isArray(audios)) {
    for (const item of audios) {
      const row = record(item);
      if (typeof row?.url === 'string' && row.url.trim()) return row.url.trim();
    }
  }
  if (typeof content?.audio_url === 'string' && content.audio_url.trim()) return content.audio_url.trim();
  throw new Error('Seed Audio returned no audio URL');
}

/** Ark Content Generation — Seed Audio 1.5 (music / sfx). */
async function seedAudio(ctx: RunContext): Promise<RunResult> {
  const prompt = textOf(ctx.args);
  const res = await fetchOk(
    `${ARK_ROOT()}/contents/generations`,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${ctx.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: ctx.modelId,
        content: [{ type: 'text', text: prompt }],
        output_format: 'mp3',
        audio_config: { sample_rate: 44100 },
        watermark: false,
      }),
      signal: AbortSignal.timeout(10 * 60_000),
    },
    'Volcengine Seed Audio',
  );
  const json = await res.json();
  const url = seedAudioUrl(json);
  const file = await fetchOk(url, { method: 'GET', signal: AbortSignal.timeout(120_000) }, 'Seed Audio download');
  const buf = Buffer.from(await file.arrayBuffer());
  const folder = ctx.verb === 'sfx' ? 'sfx' : 'music';
  return storeAudioMp3(`assets/audio/${folder}/seed-audio.mp3`, buf, {
    provider: ctx.provider,
    mode: 'live',
    verb: ctx.verb,
    model: ctx.modelId,
  });
}

function gensongCreds(apiKey: string): { accessKeyId: string; secretAccessKey: string } | null {
  const envAk = (process.env.GENSONG_ACCESS_KEY_ID || '').trim();
  const envSk = (process.env.GENSONG_SECRET_ACCESS_KEY || '').trim();
  if (envAk && envSk) return { accessKeyId: envAk, secretAccessKey: envSk };
  if (apiKey.startsWith('gensong:')) {
    const rest = apiKey.slice('gensong:'.length);
    const i = rest.indexOf(':');
    if (i > 0) return { accessKeyId: rest.slice(0, i).trim(), secretAccessKey: rest.slice(i + 1).trim() };
  }
  if (/^AK[A-Za-z0-9]+:.+/.test(apiKey)) {
    const i = apiKey.indexOf(':');
    return { accessKeyId: apiKey.slice(0, i), secretAccessKey: apiKey.slice(i + 1) };
  }
  return null;
}

async function gensong(ctx: RunContext): Promise<RunResult> {
  const creds = gensongCreds(ctx.apiKey);
  if (!creds) {
    throw new Error(
      'GenSongV4 needs GENSONG_ACCESS_KEY_ID + GENSONG_SECRET_ACCESS_KEY, or platform key gensong:AccessKeyId:SecretAccessKey',
    );
  }
  const host = (process.env.GENSONG_HOST || 'open.volcengineapi.com').replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const prompt = textOf(ctx.args);
  const lyrics = String(ctx.args.lyrics || '').trim();
  const durationRaw = Number(ctx.args.duration ?? ctx.args.seconds ?? 60);
  const duration = Math.min(240, Math.max(30, Number.isFinite(durationRaw) ? Math.round(durationRaw) : 60));
  const createBody: Record<string, unknown> = { Duration: duration };
  if (lyrics) createBody.Lyrics = lyrics;
  else createBody.Prompt = prompt;

  const post = async (action: string, body: Record<string, unknown>) => {
    const payload = JSON.stringify(body);
    const signed = signVolcOpenApiRequest({
      accessKeyId: creds.accessKeyId,
      secretAccessKey: creds.secretAccessKey,
      method: 'POST',
      host,
      path: '/',
      query: { Action: action, Version: '2024-08-12' },
      body: payload,
      region: 'cn-beijing',
      service: 'imagination',
    });
    const res = await fetch(signed.url, {
      method: 'POST',
      headers: signed.headers,
      body: payload,
      signal: AbortSignal.timeout(60_000),
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* keep null */
    }
    if (!res.ok) {
      const root = record(json);
      throw new Error(
        (typeof root?.Message === 'string' && root.Message) ||
          `GenSong ${action} failed (HTTP ${res.status}): ${text.slice(0, 200)}`,
      );
    }
    return json;
  };

  const created = await post('GenSongV4', createBody);
  const createdRoot = record(created);
  const createdResult = record(createdRoot?.Result) ?? createdRoot;
  const taskId = String(createdResult?.TaskID ?? createdResult?.TaskId ?? createdRoot?.TaskID ?? '').trim();
  if (!taskId) throw new Error('GenSongV4 did not return TaskID');

  const deadline = Date.now() + 10 * 60_000;
  while (Date.now() < deadline) {
    const queried = await post('QuerySong', { TaskID: taskId });
    const root = record(queried);
    const result = record(root?.Result) ?? root;
    if (!result) throw new Error('QuerySong returned empty result');
    const statusRaw = result.Status;
    const status =
      typeof statusRaw === 'number'
        ? statusRaw
        : typeof statusRaw === 'string' && /^\d+$/.test(statusRaw)
          ? Number(statusRaw)
          : NaN;
    if (status === 2) {
      const detail = record(result.SongDetail);
      const audioUrl = typeof detail?.AudioUrl === 'string' ? detail.AudioUrl.trim() : '';
      if (!audioUrl) throw new Error('GenSongV4 succeeded without SongDetail.AudioUrl');
      const file = await fetchOk(audioUrl, { method: 'GET', signal: AbortSignal.timeout(120_000) }, 'GenSong download');
      const buf = Buffer.from(await file.arrayBuffer());
      return storeAudioMp3('assets/audio/music/gensong.mp3', buf, {
        provider: ctx.provider,
        mode: 'live',
        verb: 'music',
        model: ctx.modelId,
        taskId,
      });
    }
    if (status === 3) {
      const failure = record(result.FailureReason);
      throw new Error(
        (typeof failure?.Msg === 'string' && failure.Msg) ||
          (typeof root?.Message === 'string' && root.Message) ||
          'GenSongV4 generation failed',
      );
    }
    await sleep(2_000);
  }
  throw new Error('GenSongV4 generation timed out');
}

async function volcMusicOrSfx(ctx: RunContext): Promise<RunResult> {
  if (/gensong/i.test(ctx.modelId)) return gensong(ctx);
  return seedAudio(ctx);
}

function doubaoAudioFromNdjson(text: string): Buffer {
  const parts: Buffer[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const item = JSON.parse(line) as { code?: number; data?: string; message?: string };
    if (item.code === 20000000) break;
    if (item.code && item.code !== 0) {
      throw new Error(item.message ?? `Doubao TTS failed (${item.code})`);
    }
    if (item.data) parts.push(Buffer.from(item.data, 'base64'));
  }
  if (!parts.length) throw new Error('Doubao returned no audio');
  return Buffer.concat(parts);
}

async function doubaoTts(ctx: RunContext): Promise<RunResult> {
  const speaker = String(ctx.args.voiceId || process.env.DOUBAO_DEFAULT_VOICE || '').trim();
  if (!speaker) {
    throw new Error('Doubao TTS requires voiceId (stock speaker or Seed-ICL S_… clone id)');
  }
  const isIcl = /^S_/i.test(speaker) || /seed-icl/i.test(ctx.modelId);
  const resourceId = isIcl ? 'seed-icl-2.0' : ctx.modelId || 'seed-tts-2.0';
  const reqParams: Record<string, unknown> = {
    text: textOf(ctx.args),
    speaker,
    audio_params: { format: 'mp3', sample_rate: 24000 },
  };
  if (isIcl) {
    reqParams.additions = JSON.stringify({ model_type: 4 });
  }
  const res = await fetchOk(
    `${SPEECH()}/api/v3/tts/unidirectional`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Api-Key': ctx.apiKey,
        'X-Api-Resource-Id': resourceId,
        'X-Api-Request-Id': globalThis.crypto.randomUUID(),
      },
      body: JSON.stringify({
        user: { uid: `xfilm-${globalThis.crypto.randomUUID()}` },
        req_params: reqParams,
      }),
      signal: AbortSignal.timeout(180_000),
    },
    'Doubao TTS',
  );
  const buf = doubaoAudioFromNdjson(await res.text());
  return storeAudioMp3('assets/audio/vo/doubao.mp3', buf, {
    provider: ctx.provider,
    mode: 'live',
    verb: 'tts',
    model: resourceId,
    voiceId: speaker,
  });
}

/** Doubao Speech Seed-Audio 1.0 (openspeech) for music/sfx verbs on doubao provider. */
async function doubaoSeedAudio(ctx: RunContext): Promise<RunResult> {
  const prompt = textOf(ctx.args);
  const sec = Number(ctx.args.duration ?? ctx.args.seconds);
  const length = Number.isFinite(sec) ? Math.min(120, Math.max(1, Math.round(sec))) : null;
  const asked =
    length === null
      ? prompt
      : `${prompt}\n\n${/\p{Script=Han}/u.test(prompt) ? `总时长 ${length} 秒。` : `Total length: ${length} seconds.}`}`;
  const requestId = globalThis.crypto.randomUUID();
  const res = await fetchOk(
    `${SPEECH()}/api/v3/tts/create`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Api-Key': ctx.apiKey,
        'X-Api-Request-Id': requestId,
      },
      body: JSON.stringify({
        model: 'seed-audio-1.0',
        text_prompt: asked.slice(0, 3000),
        audio_config: { format: 'mp3', sample_rate: 44100 },
      }),
      signal: AbortSignal.timeout(180_000),
    },
    'Doubao Seed-Audio',
  );
  const body = (await res.json()) as { code?: number; message?: string; audio?: string };
  if (body.code !== undefined && body.code !== 0 && body.code !== 20000000) {
    throw new Error(body.message || `Doubao Seed-Audio failed (${body.code})`);
  }
  if (!body.audio) throw new Error('Doubao Seed-Audio returned no audio');
  const buf = Buffer.from(body.audio, 'base64');
  const folder = ctx.verb === 'sfx' ? 'sfx' : 'music';
  return storeAudioMp3(`assets/audio/${folder}/doubao.mp3`, buf, {
    provider: ctx.provider,
    mode: 'live',
    verb: ctx.verb,
    model: 'seed-audio-1.0',
    requestId,
  });
}

async function doubaoAsr(ctx: RunContext): Promise<RunResult> {
  const audioUrl = String(ctx.args.url || ctx.args.audioUrl || '');
  if (!audioUrl) throw new Error('Doubao ASR requires audio url');
  const requestId = globalThis.crypto.randomUUID();
  // Prefer flash when audio can be fetched; fall back to submit+query with URL.
  if (/^https?:\/\//i.test(audioUrl)) {
    const submit = await fetchOk(
      `${SPEECH()}/api/v3/auc/bigmodel/submit`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Api-Key': ctx.apiKey,
          'X-Api-Resource-Id': 'volc.seedasr.auc',
          'X-Api-Request-Id': requestId,
          'X-Api-Sequence': '-1',
        },
        body: JSON.stringify({
          user: { uid: 'xfilm' },
          audio: { url: audioUrl, format: 'mp3' },
          request: { model_name: 'bigmodel', enable_itn: true, enable_punc: true, show_utterances: true },
        }),
      },
      'Doubao ASR submit',
    );
    await submit.body?.cancel().catch(() => {});
    const status = submit.headers.get('X-Api-Status-Code');
    if (status !== '20000000') {
      throw new Error(`Doubao ASR submit failed (${status}): ${submit.headers.get('X-Api-Message') || ''}`);
    }
    const deadline = Date.now() + 5 * 60_000;
    while (Date.now() < deadline) {
      const query = await fetch(
        `${SPEECH()}/api/v3/auc/bigmodel/query`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Api-Key': ctx.apiKey,
            'X-Api-Resource-Id': 'volc.seedasr.auc',
            'X-Api-Request-Id': requestId,
            'X-Api-Sequence': '-1',
          },
          body: '{}',
          signal: AbortSignal.timeout(60_000),
        },
      );
      const qStatus = query.headers.get('X-Api-Status-Code');
      if (qStatus === '20000001' || qStatus === '20000002') {
        await query.body?.cancel().catch(() => {});
        await sleep(2_000);
        continue;
      }
      if (qStatus === '20000003') {
        await query.body?.cancel().catch(() => {});
        return {
          text: '',
          receipt: { provider: 'doubao', mode: 'live', verb: 'asr', model: ctx.modelId, requestId, empty: true },
        };
      }
      if (qStatus !== '20000000') {
        await query.body?.cancel().catch(() => {});
        throw new Error(`Doubao ASR failed (${qStatus}): ${query.headers.get('X-Api-Message') || ''}`);
      }
      const body = (await query.json()) as { result?: { text?: string } };
      return {
        text: body.result?.text || '',
        receipt: { provider: 'doubao', mode: 'live', verb: 'asr', model: ctx.modelId, requestId },
      };
    }
    throw new Error('Doubao ASR timed out');
  }
  throw new Error('Doubao ASR requires an https audio url');
}

export const volcengineAdapter: ProviderAdapter = {
  id: 'volcengine',
  verbs: ['video', 'image', 'music', 'sfx'],
  async run(ctx) {
    if (ctx.verb === 'image') return image(ctx);
    if (ctx.verb === 'video') return video(ctx);
    if (ctx.verb === 'music' || ctx.verb === 'sfx') return volcMusicOrSfx(ctx);
    throw new Error(`Volcengine does not support ${ctx.verb}`);
  },
};

export const doubaoAdapter: ProviderAdapter = {
  id: 'doubao',
  verbs: ['tts', 'asr', 'sfx', 'music'],
  async run(ctx) {
    if (ctx.verb === 'tts') return doubaoTts(ctx);
    if (ctx.verb === 'asr') return doubaoAsr(ctx);
    if (ctx.verb === 'sfx' || ctx.verb === 'music') return doubaoSeedAudio(ctx);
    throw new Error(`Doubao does not support ${ctx.verb}`);
  },
};
