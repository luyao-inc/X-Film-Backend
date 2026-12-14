import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { config } from '../config.ts';
import { hashPassword, id, now } from '../lib/crypto.ts';
import { closeDb, exec, query } from './pool.ts';
import { seedCommunity } from './seed-community.ts';

const SEED_MODELS = [
  { verb: 'tts', provider: 'elevenlabs', model_id: 'eleven_v4', name: 'ElevenLabs Eleven v4', rate: 2, clones: 'also' as const },
  { verb: 'tts', provider: 'elevenlabs', model_id: 'eleven_v4_turbo', name: 'ElevenLabs Eleven v4 Turbo', rate: 1.5 },
  { verb: 'tts', provider: 'inworld', model_id: 'inworld-tts-2', name: 'Inworld TTS-2', rate: 1.5 },
  { verb: 'sts', provider: 'elevenlabs', model_id: 'multilingual_sts_v2', name: 'ElevenLabs Multilingual STS v2', rate: 2, clones: 'also' as const },
  { verb: 'music', provider: 'elevenlabs', model_id: 'music_v2.5', name: 'ElevenLabs Music v2.5', rate: 3 },
  { verb: 'sfx', provider: 'elevenlabs', model_id: 'sound_effects_v3', name: 'ElevenLabs Sound Effects v3', rate: 2 },
  { verb: 'asr', provider: 'elevenlabs', model_id: 'scribe_v2', name: 'ElevenLabs Scribe v2', rate: 1 },
  { verb: 'image', provider: 'openai', model_id: 'gpt-image-2.5', name: 'GPT Image 2.5 Flare', rate: 4 },
  { verb: 'video', provider: 'volcengine', model_id: 'seedance-2.0', name: 'Seedance 2.0', rate: 12 },
];

export async function migrate() {
  const schema = readFileSync(resolve(config.root, 'src/db/schema.sql'), 'utf8');
  await exec(schema);

  /* Existing installs created payload as JSONB; that round-trips into different bytes than
     the sha256 recorded at seed. Coerce to TEXT so routes can serve the exact body. */
  await exec(`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'community_library_shards'
          AND column_name = 'payload' AND udt_name = 'jsonb'
      ) THEN
        ALTER TABLE community_library_shards
          ALTER COLUMN payload TYPE TEXT USING payload::text;
      END IF;
    END $$;
  `);

  const admin = await query<{ id: string }>(
    'SELECT id FROM admin_users WHERE username = $1',
    [config.adminUsername],
  );
  if (!admin.rowCount) {
    await query(
      `INSERT INTO admin_users (id, username, password_hash, created_at) VALUES ($1, $2, $3, $4)`,
      [id('adm'), config.adminUsername, hashPassword(config.adminPassword), now()],
    );
    console.log(`Bootstrapped admin user: ${config.adminUsername}`);
  }

  for (const [i, m] of SEED_MODELS.entries()) {
    const catalogId = `mdl_${m.verb}_${m.provider}_${m.model_id}`.replace(/[^a-z0-9_]/gi, '_');
    await query(
      `INSERT INTO model_catalog
        (id, verb, provider, model_id, name, enabled, billing, credit_rate, clones, dialogue, sort_order, created_at)
       VALUES ($1,$2,$3,$4,$5,TRUE,'per_call',$6,$7,FALSE,$8,$9)
       ON CONFLICT (verb, provider, model_id) DO NOTHING`,
      [catalogId, m.verb, m.provider, m.model_id, m.name, m.rate, m.clones ?? null, i, now()],
    );
  }

  if (config.elevenLabsKey) {
    await query(
      `INSERT INTO platform_keys (id, provider, api_key, updated_at)
       VALUES ($1, 'elevenlabs', $2, $3)
       ON CONFLICT (provider) DO UPDATE SET api_key = EXCLUDED.api_key, updated_at = EXCLUDED.updated_at`,
      [id('pkey'), config.elevenLabsKey, now()],
    );
  }

  // Import upstream catalog into community_entries owned by the xfilm member profile.
  try {
    await seedCommunity({ force: false });
  } catch (e) {
    console.warn(`[migrate] community seed skipped: ${(e as Error).message}`);
  }
}

if (process.argv[1]?.includes('migrate')) {
  migrate()
    .then(async () => {
      console.log('Migration complete');
      await closeDb();
    })
    .catch(async (e) => {
      console.error(e);
      await closeDb();
      process.exit(1);
    });
}
