import { config } from '../../config.ts';
import { query } from '../../db/pool.ts';
import { storeResultBytes } from '../../lib/s3.ts';

async function getKey() {
  if (config.elevenLabsKey) return config.elevenLabsKey;
  const res = await query<{ api_key: string }>(
    `SELECT api_key FROM platform_keys WHERE provider = 'elevenlabs'`,
  );
  return res.rows[0]?.api_key || '';
}

/** Minimal TTS stub/real call for smoke tests. */
export async function runElevenLabsTts(text: string) {
  const key = await getKey();
  const safeText = (text || 'Hello from FilmGo').slice(0, 500);

  if (key) {
    try {
      const res = await fetch('https://api.elevenlabs.io/v1/text-to-speech/21m00Tcm4TlvDq8ikWAM', {
        method: 'POST',
        headers: {
          'xi-api-key': key,
          'content-type': 'application/json',
          accept: 'audio/mpeg',
        },
        body: JSON.stringify({
          text: safeText,
          model_id: 'eleven_multilingual_v2',
        }),
        signal: AbortSignal.timeout(60_000),
      });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        const stored = await storeResultBytes('assets/audio/vo/line.mp3', buf, 'audio/mpeg');
        return {
          files: [{ path: 'assets/audio/vo/line.mp3', url: stored.url }],
          index: [],
          receipt: { provider: 'elevenlabs', mode: 'live' },
        };
      }
    } catch (e) {
      console.warn('[elevenlabs] live call failed, falling back to stub', e);
    }
  }

  // Tiny valid-ish MP3 frame placeholder bytes — enough for local protocol smoke tests.
  const stub = Buffer.from(
    'SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4Ljc2LjEwMAAAAAAAAAAAAAAA//tQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWGluZwAAAA8AAAACAAADhAC7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7//////////////////////////////////////////////////////////////////8AAAAATGF2YzU4LjEzAAAAAAAAAAAAAAAAJAAAAAAAAAAAA4Sp2K6WAAAAAAAAAAAAAAAAAAAA//tQxAADwAABpAAAACAAADSAAAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
    'base64',
  );
  const stored = await storeResultBytes('assets/audio/vo/line.mp3', stub, 'audio/mpeg');
  return {
    files: [{ path: 'assets/audio/vo/line.mp3', url: stored.url }],
    index: [],
    receipt: { provider: 'elevenlabs', mode: 'stub', text: safeText },
  };
}
