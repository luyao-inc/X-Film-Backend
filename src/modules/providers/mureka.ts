import type { ProviderAdapter, RunContext, RunResult } from './types.ts';
import { allowStub, fetchOk, sleep, stubAudio, storeAudioMp3, storeBinary, textOf } from './common.ts';

type MurekaChoice = {
  url?: string;
  audio_url?: string;
  wav_url?: string;
  flac_url?: string;
};

type MurekaTask = {
  id?: string;
  status?: string;
  failed_reason?: string;
  choices?: MurekaChoice[];
};

function pickUrl(choice: MurekaChoice | undefined): string | undefined {
  return choice?.audio_url || choice?.url || choice?.wav_url || choice?.flac_url;
}

async function awaitSong(base: string, apiKey: string, initial: MurekaTask): Promise<MurekaTask> {
  if (!initial.id) throw new Error('Mureka did not return a task id');
  const deadline = Date.now() + 10 * 60_000;
  let task = initial;
  while (Date.now() < deadline) {
    if (task.status === 'succeeded') {
      if (!task.choices?.length) throw new Error('Mureka succeeded without audio choices');
      return task;
    }
    if (task.status && ['failed', 'timeouted', 'cancelled'].includes(task.status)) {
      throw new Error(task.failed_reason || `Mureka generation ${task.status}`);
    }
    await sleep(2_000);
    const res = await fetchOk(
      `${base}/v1/song/query/${encodeURIComponent(initial.id)}`,
      { method: 'GET', headers: { authorization: `Bearer ${apiKey}` } },
      'Mureka poll',
    );
    task = (await res.json()) as MurekaTask;
  }
  throw new Error('Mureka generation timed out');
}

async function music(ctx: RunContext): Promise<RunResult> {
  const base = (process.env.MUREKA_BASE_URL || 'https://api.mureka.ai').replace(/\/$/, '');
  const model = ctx.modelId === 'auto' ? 'auto' : ctx.modelId || 'mureka-9.5';
  const prompt = textOf(ctx.args);
  const lyrics = String(ctx.args.lyrics || '').trim();
  const endpoint = lyrics ? '/v1/song/generate' : '/v1/song/easy-generate';
  const body = lyrics
    ? { model, n: 1, lyrics, prompt: prompt || undefined }
    : { model, n: 1, prompt, styles: String(ctx.args.styles || '') || undefined };

  const created = await fetchOk(
    `${base}${endpoint}`,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${ctx.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    },
    'Mureka generate',
  );
  const initial = (await created.json()) as MurekaTask;
  const task = await awaitSong(base, ctx.apiKey, initial);
  const url = pickUrl(task.choices?.[0]);
  if (!url) throw new Error('Mureka returned no audio URL');
  const file = await fetchOk(url, { method: 'GET', signal: AbortSignal.timeout(120_000) }, 'Mureka download');
  const buf = Buffer.from(await file.arrayBuffer());
  const ct = file.headers.get('content-type') || 'audio/mpeg';
  const isWav = ct.includes('wav');
  const path = `assets/audio/music/mureka.${isWav ? 'wav' : 'mp3'}`;
  const receipt = {
    provider: 'mureka',
    mode: 'live',
    verb: 'music',
    model,
    taskId: task.id || null,
  };
  return isWav
    ? storeBinary(path, buf, 'audio/wav', receipt)
    : storeAudioMp3(path, buf, receipt);
}

export const murekaAdapter: ProviderAdapter = {
  id: 'mureka',
  verbs: ['music'],
  async run(ctx) {
    try {
      if (ctx.verb === 'music') return music(ctx);
      throw new Error(`Mureka does not support ${ctx.verb}`);
    } catch (e) {
      if (allowStub() && ctx.verb === 'music') return stubAudio('mureka', 'music', textOf(ctx.args));
      throw e;
    }
  },
};
