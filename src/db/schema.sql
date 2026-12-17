-- xfilm cloud control plane

CREATE TABLE IF NOT EXISTS members (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  username TEXT UNIQUE,
  avatar_url TEXT,
  credits NUMERIC(14, 4) NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  last_login_at BIGINT
);

CREATE TABLE IF NOT EXISTS member_sessions (
  token_hash TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_member_sessions_member ON member_sessions(member_id);

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  device TEXT,
  created_at BIGINT NOT NULL,
  revoked_at BIGINT
);
CREATE INDEX IF NOT EXISTS idx_api_keys_member ON api_keys(member_id);

CREATE TABLE IF NOT EXISTS connect_challenges (
  state TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  device TEXT,
  member_id TEXT REFERENCES members(id) ON DELETE CASCADE,
  code_hash TEXT,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  consumed_at BIGINT
);

CREATE TABLE IF NOT EXISTS admin_users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS model_catalog (
  id TEXT PRIMARY KEY,
  verb TEXT NOT NULL,
  provider TEXT NOT NULL,
  model_id TEXT NOT NULL,
  name TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  billing TEXT NOT NULL DEFAULT 'per_call'
    CHECK (billing IN ('per_call', 'per_1k_chars', 'per_1k_tokens', 'per_second')),
  credit_rate NUMERIC(14, 6) NOT NULL DEFAULT 1,
  clones TEXT CHECK (clones IS NULL OR clones IN ('also', 'only')),
  dialogue BOOLEAN NOT NULL DEFAULT FALSE,
  spec JSONB,
  vendor_pricing JSONB,
  sort_order INT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  UNIQUE (verb, provider, model_id)
);
CREATE INDEX IF NOT EXISTS idx_model_catalog_verb ON model_catalog(verb, enabled);

CREATE TABLE IF NOT EXISTS platform_keys (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL UNIQUE,
  api_key TEXT NOT NULL,
  meta JSONB,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_defaults (
  verb TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  model_id TEXT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS system_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS vendor_model_price_snapshots (
  id SERIAL PRIMARY KEY,
  model_id TEXT NOT NULL,
  vendor TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT '',
  price_official TEXT NOT NULL DEFAULT '',
  cny_approx TEXT NOT NULL DEFAULT '',
  scenario TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  note TEXT,
  fx_usd_cny NUMERIC(10, 4),
  fingerprint TEXT NOT NULL,
  payload JSONB NOT NULL,
  fetched_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_vendor_price_snapshots_model
  ON vendor_model_price_snapshots(model_id, fetched_at DESC);

CREATE TABLE IF NOT EXISTS credit_ledger (
  id SERIAL PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  delta NUMERIC(14, 4) NOT NULL,
  balance_after NUMERIC(14, 4) NOT NULL,
  reason TEXT NOT NULL,
  ref_type TEXT,
  ref_id TEXT,
  actor_type TEXT,
  actor_id TEXT,
  vendor_cost_cny NUMERIC(14, 6),
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_credit_ledger_member ON credit_ledger(member_id, created_at DESC);

CREATE TABLE IF NOT EXISTS media_runs (
  key TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  verb TEXT NOT NULL,
  model TEXT,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
  request JSONB NOT NULL,
  result JSONB,
  error TEXT,
  credits NUMERIC(14, 4) NOT NULL DEFAULT 0,
  charged BOOLEAN NOT NULL DEFAULT FALSE,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_media_runs_member ON media_runs(member_id, created_at DESC);

CREATE TABLE IF NOT EXISTS media_uploads (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  object_key TEXT NOT NULL,
  bytes BIGINT,
  content_type TEXT,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS community_profiles (
  member_id TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  name TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  bio TEXT NOT NULL DEFAULT '',
  avatar TEXT,
  pronouns TEXT,
  headline TEXT,
  location TEXT,
  links JSONB NOT NULL DEFAULT '[]'::jsonb,
  banner TEXT,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_community_profiles_name ON community_profiles(lower(name));

CREATE TABLE IF NOT EXISTS community_follows (
  follower_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  following_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (follower_id, following_id),
  CHECK (follower_id <> following_id)
);
CREATE INDEX IF NOT EXISTS idx_community_follows_following ON community_follows(following_id);

CREATE TABLE IF NOT EXISTS community_works (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'media',
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  cover_url TEXT,
  object_key TEXT,
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  likes INT NOT NULL DEFAULT 0,
  saves INT NOT NULL DEFAULT 0,
  comments INT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  withdrawn_at BIGINT
);
CREATE INDEX IF NOT EXISTS idx_community_works_owner ON community_works(owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS community_submissions (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  work_id TEXT REFERENCES community_works(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'committed', 'withdrawn')),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS community_likes (
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  work_id TEXT NOT NULL REFERENCES community_works(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (member_id, work_id)
);

CREATE TABLE IF NOT EXISTS community_saves (
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  work_id TEXT NOT NULL REFERENCES community_works(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (member_id, work_id)
);

CREATE TABLE IF NOT EXISTS community_comments (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES community_works(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES community_comments(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  likes INT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_community_comments_work ON community_comments(work_id, created_at);

CREATE TABLE IF NOT EXISTS community_comment_likes (
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  comment_id TEXT NOT NULL REFERENCES community_comments(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (member_id, comment_id)
);

CREATE TABLE IF NOT EXISTS community_notifications (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  body JSONB NOT NULL DEFAULT '{}'::jsonb,
  read_at BIGINT,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_community_notifications_member ON community_notifications(member_id, created_at DESC);

CREATE TABLE IF NOT EXISTS community_reports (
  id SERIAL PRIMARY KEY,
  reporter_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  target_id TEXT NOT NULL,
  comment_id TEXT,
  reason TEXT NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_at BIGINT NOT NULL
);

-- Catalog listing rows owned by real members (community_profiles). Seed may import
-- from an upstream mirror once; authors always resolve through owner_id → members.
CREATE TABLE IF NOT EXISTS community_entries (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('skill', 'example', 'tutorial', 'collection')),
  slug TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  payload JSONB NOT NULL,
  -- Upstream path used only to proxy blobs (skills/films/tutorials) while xfilm owns the row.
  source_owner TEXT,
  source_slug TEXT,
  sort_order INT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  UNIQUE (kind, slug)
);
CREATE INDEX IF NOT EXISTS idx_community_entries_owner ON community_entries(owner_id, kind);
CREATE INDEX IF NOT EXISTS idx_community_entries_kind ON community_entries(kind, sort_order);

-- Non-entry catalog shelves (featured/news/trusted/…) plus optional stats blob.
-- Not a substitute for authors — those live in members / community_profiles / community_entries.
CREATE TABLE IF NOT EXISTS community_catalog (
  id TEXT PRIMARY KEY,
  payload JSONB NOT NULL,
  source TEXT NOT NULL DEFAULT 'openfilm.dev',
  updated_at BIGINT NOT NULL
);

-- Rewritten community library shards (materials packs). Pack `by` / item `by` are xfilm;
-- binary blobs stay content-addressed on the upstream CDN and are proxied by hash.
-- `payload` is the exact JSON text that was hashed into `sha256` — must not be JSONB
-- (re-serializing breaks the desktop community-library checksum).
CREATE TABLE IF NOT EXISTS community_library_shards (
  sha256 TEXT PRIMARY KEY,
  bytes INT NOT NULL,
  payload TEXT NOT NULL,
  source_sha256 TEXT,
  updated_at BIGINT NOT NULL
);
