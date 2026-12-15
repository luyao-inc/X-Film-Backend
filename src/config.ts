import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function loadDotEnv() {
  const path = resolve(root, '.env');
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i < 0) continue;
    const key = t.slice(0, i).trim();
    let val = t.slice(i + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
}

loadDotEnv();

function num(name: string, fallback: number) {
  const v = process.env[name];
  if (!v) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export const config = {
  root,
  port: num('PORT', 5300),
  publicUrl: (process.env.PUBLIC_URL || 'http://127.0.0.1:5300').replace(/\/$/, ''),
  frontUrl: (process.env.FRONT_URL || 'http://127.0.0.1:5310').replace(/\/$/, ''),
  databaseUrl: process.env.DATABASE_URL || 'postgres://filmgo:filmgo@127.0.0.1:5437/filmgo',
  redisUrl: process.env.REDIS_URL || '',
  s3: {
    endpoint: process.env.S3_ENDPOINT || '',
    region: process.env.S3_REGION || 'us-east-1',
    accessKey: process.env.S3_ACCESS_KEY || 'filmgominio',
    secretKey: process.env.S3_SECRET_KEY || 'filmgominio123',
    bucket: process.env.S3_BUCKET || 'filmgo',
    publicUrl: (process.env.S3_PUBLIC_URL || '').replace(/\/$/, ''),
  },
  elevenLabsKey: process.env.ELEVENLABS_API_KEY || '',
  adminUsername: process.env.ADMIN_USERNAME || 'admin',
  adminPassword: process.env.ADMIN_PASSWORD || 'admin888',
  sessionTtlDays: num('SESSION_TTL_DAYS', 30),
  connectTtlMinutes: num('CONNECT_TTL_MINUTES', 10),
  smtp: {
    host: process.env.SMTP_HOST?.trim() || 'smtp.qq.com',
    port: num('SMTP_PORT', 587),
    user: process.env.SMTP_USER?.trim() || '',
    password: process.env.SMTP_PASSWORD?.trim() || '',
    fromEmail: process.env.SMTP_FROM_EMAIL?.trim() || process.env.SMTP_USER?.trim() || '',
    fromName: process.env.SMTP_FROM_NAME?.trim() || 'xfilm',
  },
  /** Echo OTP in API response only when forced, or when SMTP is not configured. */
  otpEcho: process.env.OTP_ECHO === '1' || !Boolean(process.env.SMTP_USER?.trim() && process.env.SMTP_PASSWORD?.trim()),
  otpTtlSeconds: num('OTP_TTL_SECONDS', 600),
  otpResendSeconds: num('OTP_RESEND_SECONDS', 60),
  /**
   * Desktop Pi agent calls `{PUBLIC_URL}/v1/agent/chat/completions` (OpenAI-compatible).
   * Without these, the catalog stays empty so Studio does not offer a dead cloud model
   * (local / own-key models still work). Set both to enable the cloud agent slot.
   */
  agentLlm: {
    baseUrl: (process.env.AGENT_LLM_BASE_URL || '').replace(/\/$/, ''),
    apiKey: process.env.AGENT_LLM_API_KEY || '',
    /** Upstream model id when the desktop asks for `xfilm/default` (or any catalog id). */
    model: process.env.AGENT_LLM_MODEL || '',
    offerId: process.env.AGENT_LLM_OFFER_ID || 'xfilm/default',
    offerName: process.env.AGENT_LLM_OFFER_NAME || 'xfilm Default',
    contextLength: num('AGENT_LLM_CONTEXT_LENGTH', 128_000),
  },
};
