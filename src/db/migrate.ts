import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { config } from '../config.ts';
import { hashPassword, id, now } from '../lib/crypto.ts';
import { closeDb, exec, query } from './pool.ts';
import { seedCommunity } from './seed-community.ts';
import { catalogModelRows } from '../modules/providers/catalog.ts';
import { seedVendorPricingIfEmpty } from '../modules/billing/vendor-pricing.ts';
import { ensureSystemSettingsRow } from '../modules/billing/system-settings.ts';

const DEFAULT_CREDIT_RATES: Record<string, number> = {
  tts: 2,
  sts: 2,
  music: 3,
  sfx: 2,
  asr: 1,
  image: 4,
  video: 12,
  'image-search': 0.5,
  'video-search': 0.5,
  'web-search': 0.5,
  translate: 1,
  llm: 1,
};

async function ensureSchemaPatches() {
  await exec(`
    ALTER TABLE model_catalog ADD COLUMN IF NOT EXISTS vendor_pricing JSONB;
    ALTER TABLE credit_ledger ADD COLUMN IF NOT EXISTS vendor_cost_cny NUMERIC(14, 6);
  `);
  // Expand billing check if an older constraint exists.
  await exec(`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'model_catalog_billing_check'
      ) THEN
        ALTER TABLE model_catalog DROP CONSTRAINT model_catalog_billing_check;
      END IF;
      ALTER TABLE model_catalog
        ADD CONSTRAINT model_catalog_billing_check
        CHECK (billing IN ('per_call', 'per_1k_chars', 'per_1k_tokens', 'per_second'));
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;
  `);
}

export async function migrate() {
  const schema = readFileSync(resolve(config.root, 'src/db/schema.sql'), 'utf8');
  await exec(schema);
  await ensureSchemaPatches();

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

  await ensureSystemSettingsRow();

  for (const m of catalogModelRows()) {
    const rate = DEFAULT_CREDIT_RATES[m.verb] ?? 1;
    const existing = await query<{ id: string }>(
      `SELECT id FROM model_catalog WHERE verb = $1 AND provider = $2 AND model_id = $3`,
      [m.verb, m.provider, m.modelId],
    );
    if (existing.rowCount) {
      await query(
        `UPDATE model_catalog SET
           name = $2,
           clones = COALESCE(clones, $3),
           dialogue = dialogue OR $4,
           spec = COALESCE(spec, $5::jsonb),
           sort_order = $6
         WHERE id = $1`,
        [
          existing.rows[0].id,
          m.name,
          m.clones,
          m.dialogue,
          m.spec ? JSON.stringify(m.spec) : null,
          m.sortOrder,
        ],
      );
      continue;
    }
    await query(
      `INSERT INTO model_catalog
        (id, verb, provider, model_id, name, enabled, billing, credit_rate, clones, dialogue, spec, sort_order, created_at)
       VALUES ($1,$2,$3,$4,$5,FALSE,'per_call',$6,$7,$8,$9::jsonb,$10,$11)`,
      [
        id('mdl'),
        m.verb,
        m.provider,
        m.modelId,
        m.name,
        rate,
        m.clones,
        m.dialogue,
        m.spec ? JSON.stringify(m.spec) : null,
        m.sortOrder,
        now(),
      ],
    );
  }

  // Disable catalog rows that are no longer in the desktop plugin sync (legacy seeds).
  const liveRows = catalogModelRows();
  const liveKeys = new Set(liveRows.map((m) => `${m.verb}\u0001${m.provider}\u0001${m.modelId}`));
  const allRows = await query<{ id: string; verb: string; provider: string; model_id: string }>(
    `SELECT id, verb, provider, model_id FROM model_catalog`,
  );
  for (const row of allRows.rows) {
    const key = `${row.verb}\u0001${row.provider}\u0001${row.model_id}`;
    if (!liveKeys.has(key)) {
      await query(`UPDATE model_catalog SET enabled = FALSE WHERE id = $1`, [row.id]);
    }
  }

  // Enable a sensible starter set — live catalog rows (desktop + Admin LLM).
  for (const m of liveRows) {
    const starter =
      m.provider === 'elevenlabs' ||
      (m.provider === 'inworld' && m.verb === 'tts') ||
      (m.provider === 'volcengine' && m.verb === 'video') ||
      (m.provider === 'volcengine' && m.verb === 'image') ||
      (m.provider === 'deepseek' && m.verb === 'llm') ||
      (m.provider === 'openai' && m.verb === 'llm') ||
      (m.provider === 'dashscope' &&
        ['qwen3.8-flash', 'qwen-image-3.0', 'happywan', 'cosyvoice-v3.5-plus'].includes(
          m.modelId,
        )) ||
      (m.provider === 'doubao' && m.modelId === 'seed-icl-2.0') ||
      (m.provider === 'volcengine' &&
        ['doubao-seed-audio-1-5-261128', 'GenSongV4'].includes(m.modelId)) ||
      (m.provider === 'sand' && m.modelId === 'magi-2') ||
      (m.provider === 'minimax' && m.modelId === 'speech-2.8-hd') ||
      (m.provider === 'mureka' && m.verb === 'music') ||
      (m.provider === 'tencent' && m.modelId === 'tencent-tts');
    if (!starter) continue;
    await query(
      `UPDATE model_catalog SET enabled = TRUE
       WHERE verb = $1 AND provider = $2 AND model_id = $3`,
      [m.verb, m.provider, m.modelId],
    );
  }

  // Clear leftover starter enables for OpenAI image when no OpenAI platform key is connected.
  // (Older migrates flipped all openai/image rows on; cloud catalog now also requires a platform key.)
  const openaiKeyed = await query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM platform_keys WHERE provider = 'openai'`,
  );
  if (Number(openaiKeyed.rows[0]?.n || 0) === 0) {
    await query(
      `UPDATE model_catalog SET enabled = FALSE
       WHERE provider = 'openai' AND verb = 'image'`,
    );
  }

  // Platform defaults: first enabled model per verb when missing or stale.
  const verbs = await query<{ verb: string }>(
    `SELECT DISTINCT verb FROM model_catalog WHERE enabled = TRUE`,
  );
  for (const { verb } of verbs.rows) {
    const existing = await query<{ provider: string; model_id: string }>(
      `SELECT provider, model_id FROM platform_defaults WHERE verb = $1`,
      [verb],
    );
    if (existing.rowCount) {
      const ok = await query(
        `SELECT 1 FROM model_catalog
         WHERE enabled = TRUE AND verb = $1 AND provider = $2 AND model_id = $3`,
        [verb, existing.rows[0].provider, existing.rows[0].model_id],
      );
      if (ok.rowCount) continue;
    }
    const pick = await query<{ provider: string; model_id: string }>(
      `SELECT provider, model_id FROM model_catalog
       WHERE enabled = TRUE AND verb = $1 ORDER BY sort_order LIMIT 1`,
      [verb],
    );
    const row = pick.rows[0];
    if (!row) continue;
    await query(
      `INSERT INTO platform_defaults (verb, provider, model_id, updated_at) VALUES ($1,$2,$3,$4)
       ON CONFLICT (verb) DO UPDATE SET
         provider = EXCLUDED.provider,
         model_id = EXCLUDED.model_id,
         updated_at = EXCLUDED.updated_at`,
      [verb, row.provider, row.model_id, now()],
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

  await seedVendorPricingIfEmpty();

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
