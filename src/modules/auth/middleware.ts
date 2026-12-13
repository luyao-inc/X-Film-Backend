import { createMiddleware } from 'hono/factory';
import { getCookie } from 'hono/cookie';
import { query } from '../../db/pool.ts';
import { sha256 } from '../../lib/crypto.ts';
import { HttpError } from '../../lib/errors.ts';

export type MemberAuth = {
  memberId: string;
  email: string;
  displayName: string;
  username: string | null;
  avatarUrl: string | null;
  via: 'api_key' | 'session';
  apiKeyId?: string;
};

export type AdminAuth = {
  adminId: string;
  username: string;
};

declare module 'hono' {
  interface ContextVariableMap {
    member?: MemberAuth;
    admin?: AdminAuth;
  }
}

async function memberFromApiKey(token: string): Promise<MemberAuth | null> {
  if (!token.startsWith('ofk_')) return null;
  const hash = sha256(token);
  const res = await query<{
    key_id: string;
    member_id: string;
    email: string;
    display_name: string;
    username: string | null;
    avatar_url: string | null;
    revoked_at: string | null;
  }>(
    `SELECT k.id AS key_id, m.id AS member_id, m.email, m.display_name, m.username, m.avatar_url, k.revoked_at::text
     FROM api_keys k JOIN members m ON m.id = k.member_id
     WHERE k.token_hash = $1`,
    [hash],
  );
  const row = res.rows[0];
  if (!row || row.revoked_at) return null;
  return {
    memberId: row.member_id,
    email: row.email,
    displayName: row.display_name,
    username: row.username,
    avatarUrl: row.avatar_url,
    via: 'api_key',
    apiKeyId: row.key_id,
  };
}

async function memberFromSession(token: string): Promise<MemberAuth | null> {
  const hash = sha256(token);
  const res = await query<{
    member_id: string;
    email: string;
    display_name: string;
    username: string | null;
    avatar_url: string | null;
    expires_at: string;
  }>(
    `SELECT m.id AS member_id, m.email, m.display_name, m.username, m.avatar_url, s.expires_at::text
     FROM member_sessions s JOIN members m ON m.id = s.member_id
     WHERE s.token_hash = $1`,
    [hash],
  );
  const row = res.rows[0];
  if (!row || Number(row.expires_at) < Date.now()) return null;
  return {
    memberId: row.member_id,
    email: row.email,
    displayName: row.display_name,
    username: row.username,
    avatarUrl: row.avatar_url,
    via: 'session',
  };
}

export async function resolveMember(c: {
  req: { header: (name: string) => string | undefined };
  get: (key: 'member') => MemberAuth | undefined;
  set: (key: 'member', value: MemberAuth) => void;
}, cookieToken?: string) {
  const auth = c.req.header('authorization');
  const bearer = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (bearer) {
    const m = (await memberFromApiKey(bearer)) || (await memberFromSession(bearer));
    if (m) {
      c.set('member', m);
      return m;
    }
  }
  if (cookieToken) {
    const m = await memberFromSession(cookieToken);
    if (m) {
      c.set('member', m);
      return m;
    }
  }
  return null;
}

export const optionalMember = createMiddleware(async (c, next) => {
  await resolveMember(c, getCookie(c, 'filmgo_session'));
  await next();
});

export const requireMember = createMiddleware(async (c, next) => {
  await resolveMember(c, getCookie(c, 'filmgo_session'));
  if (!c.get('member')) throw new HttpError(401, 'Sign in required');
  await next();
});

export const requireApiKey = createMiddleware(async (c, next) => {
  const auth = c.req.header('authorization');
  const bearer = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const m = bearer ? await memberFromApiKey(bearer) : null;
  if (!m) throw new HttpError(401, 'Valid FilmGo API key required');
  c.set('member', m);
  await next();
});

export const requireAdmin = createMiddleware(async (c, next) => {
  const auth = c.req.header('authorization');
  const bearer = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const cookie = getCookie(c, 'filmgo_admin') || bearer;
  if (!cookie) throw new HttpError(401, 'Admin sign in required');
  const hash = sha256(cookie);
  const res = await query<{ admin_id: string; username: string; expires_at: string }>(
    `SELECT a.id AS admin_id, a.username, s.expires_at::text
     FROM admin_sessions s JOIN admin_users a ON a.id = s.admin_id
     WHERE s.token_hash = $1`,
    [hash],
  );
  const row = res.rows[0];
  if (!row || Number(row.expires_at) < Date.now()) throw new HttpError(401, 'Admin sign in required');
  c.set('admin', { adminId: row.admin_id, username: row.username });
  await next();
});
