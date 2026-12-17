import { Hono } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import { createHash, randomInt } from 'node:crypto';
import { config } from '../../config.ts';
import { query } from '../../db/pool.ts';
import { hashPassword, id, mintApiKey, now, randomToken, sha256, verifyPassword } from '../../lib/crypto.ts';
import { HttpError, jsonError } from '../../lib/errors.ts';
import { cache } from '../../lib/redis.ts';
import { isSmtpConfigured, sendVerificationEmail } from '../../lib/smtp.ts';
import { optionalMember, requireMember } from './middleware.ts';

export const authRoutes = new Hono();

function sessionCookie(c: Parameters<typeof setCookie>[0], token: string, days = config.sessionTtlDays) {
  const crossSite = /^https:\/\//i.test(config.frontUrl) && !/localhost|127\.0\.0\.1/i.test(config.frontUrl);
  setCookie(c, 'xfilm_session', token, {
    httpOnly: true,
    sameSite: crossSite ? 'None' : 'Lax',
    secure: crossSite || config.publicUrl.startsWith('https:'),
    path: '/',
    maxAge: days * 24 * 60 * 60,
  });
}

async function createSession(memberId: string) {
  const token = randomToken(32);
  const expires = now() + config.sessionTtlDays * 24 * 60 * 60 * 1000;
  await query(
    `INSERT INTO member_sessions (token_hash, member_id, created_at, expires_at) VALUES ($1,$2,$3,$4)`,
    [sha256(token), memberId, now(), expires],
  );
  return token;
}

function otpCodeKey(email: string) {
  return `otp:code:${email}`;
}
function otpCooldownKey(email: string) {
  return `otp:cool:${email}`;
}
function otpAttemptsKey(email: string) {
  return `otp:try:${email}`;
}

function sixDigitCode() {
  return String(randomInt(100000, 1000000));
}

/** OpenFilm-style: email → 6-digit code (login or auto-register). */
authRoutes.post('/api/account/email/start', async (c) => {
  try {
    const body = await c.req.json<{ email?: string }>().catch(() => {
      throw new HttpError(400, 'Invalid JSON body');
    });
    const email = body.email?.trim().toLowerCase();
    if (!email || !email.includes('@')) throw new HttpError(400, 'Valid email required');

    const cool = await cache.get(otpCooldownKey(email));
    if (cool) {
      const wait = Math.max(1, Math.ceil((Number(cool) - Date.now()) / 1000));
      throw new HttpError(429, `请 ${wait} 秒后再重发`);
    }

    const code = sixDigitCode();
    await cache.set(otpCodeKey(email), JSON.stringify({ code, createdAt: now() }), config.otpTtlSeconds);
    await cache.set(
      otpCooldownKey(email),
      String(Date.now() + config.otpResendSeconds * 1000),
      config.otpResendSeconds,
    );
    await cache.del(otpAttemptsKey(email));

    /* OTP_ECHO=1: always return debugCode (Render free blocks SMTP). Mail is best-effort. */
    if (config.otpEcho) {
      try {
        if (isSmtpConfigured()) await sendVerificationEmail(email, code);
      } catch (err) {
        console.warn(`[otp] mail skipped (echo mode): ${err instanceof Error ? err.message : err}`);
      }
      console.log(`[otp] ${email} → ${code}`);
    } else {
      try {
        await sendVerificationEmail(email, code);
      } catch (err) {
        await cache.del(otpCodeKey(email));
        await cache.del(otpCoolKey(email));
        throw new HttpError(502, err instanceof Error ? err.message : '邮件发送失败');
      }
    }

    return c.json({
      ok: true,
      resendAfter: config.otpResendSeconds,
      message: config.otpEcho
        ? '验证码已生成（开发回显）'
        : isSmtpConfigured()
          ? '验证码已发送到邮箱'
          : '验证码已生成（开发模式）',
      ...(config.otpEcho ? { debugCode: code } : {}),
    });
  } catch (e) {
    return jsonError(c, e);
  }
});

authRoutes.post('/api/account/email/verify', async (c) => {
  try {
    const body = await c.req.json<{ email?: string; code?: string }>().catch(() => {
      throw new HttpError(400, 'Invalid JSON body');
    });
    const email = body.email?.trim().toLowerCase();
    const code = body.code?.trim().replace(/\s+/g, '') || '';
    if (!email || !email.includes('@')) throw new HttpError(400, 'Valid email required');
    if (!/^\d{6}$/.test(code)) throw new HttpError(400, '请输入 6 位验证码');

    const storedRaw = await cache.get(otpCodeKey(email));
    if (!storedRaw) throw new HttpError(400, '验证码已过期，请重新获取');
    let stored: { code: string };
    try {
      stored = JSON.parse(storedRaw) as { code: string };
    } catch {
      throw new HttpError(400, '验证码已过期，请重新获取');
    }

    const tries = Number((await cache.get(otpAttemptsKey(email))) || '0');
    if (tries >= 8) throw new HttpError(429, '尝试次数过多，请重新获取验证码');

    if (stored.code !== code) {
      await cache.set(otpAttemptsKey(email), String(tries + 1), config.otpTtlSeconds);
      throw new HttpError(401, '验证码不正确');
    }

    await cache.del(otpCodeKey(email));
    await cache.del(otpAttemptsKey(email));
    await cache.del(otpCooldownKey(email));

    const existing = await query<{ id: string; display_name: string; credits: string }>(
      `SELECT id, display_name, credits::text AS credits FROM members WHERE email = $1`,
      [email],
    );
    let memberId: string;
    let displayName: string;
    let credits: number;

    if (existing.rows[0]) {
      memberId = existing.rows[0].id;
      displayName = existing.rows[0].display_name;
      credits = Number(existing.rows[0].credits);
      await query('UPDATE members SET last_login_at = $2 WHERE id = $1', [memberId, now()]);
    } else {
      memberId = id('mem');
      displayName = email.split('@')[0] || 'xfilm user';
      credits = 100;
      await query(
        `INSERT INTO members (id, email, password_hash, display_name, credits, created_at, last_login_at)
         VALUES ($1,$2,$3,$4,$5,$6,$6)`,
        [memberId, email, hashPassword(randomToken(24)), displayName, credits, now()],
      );
    }

    const token = await createSession(memberId);
    sessionCookie(c, token);
    return c.json({
      member: { id: memberId, email, displayName, credits },
    });
  } catch (e) {
    return jsonError(c, e);
  }
});

authRoutes.post('/api/account/register', async (c) => {
  try {
    const body = await c.req.json<{ email?: string; password?: string; displayName?: string }>().catch(() => {
      throw new HttpError(400, 'Invalid JSON body');
    });
    const email = body.email?.trim().toLowerCase();
    const password = body.password || '';
    const displayName = body.displayName?.trim() || email?.split('@')[0] || 'xfilm user';
    if (!email || !email.includes('@')) throw new HttpError(400, 'Valid email required');
    if (password.length < 6) throw new HttpError(400, 'Password must be at least 6 characters');
    const exists = await query('SELECT 1 FROM members WHERE email = $1', [email]);
    if (exists.rowCount) throw new HttpError(409, 'Email already registered');
    const memberId = id('mem');
    await query(
      `INSERT INTO members (id, email, password_hash, display_name, credits, created_at, last_login_at)
       VALUES ($1,$2,$3,$4,$5,$6,$6)`,
      [memberId, email, hashPassword(password), displayName, 100, now()],
    );
    const token = await createSession(memberId);
    sessionCookie(c, token);
    return c.json({
      member: { id: memberId, email, displayName, credits: 100 },
    });
  } catch (e) {
    return jsonError(c, e);
  }
});

authRoutes.post('/api/account/login', async (c) => {
  try {
    const body = await c.req.json<{ email?: string; password?: string }>();
    const email = body.email?.trim().toLowerCase();
    const password = body.password || '';
    const res = await query<{ id: string; password_hash: string; display_name: string; credits: string }>(
      `SELECT id, password_hash, display_name, credits::text AS credits FROM members WHERE email = $1`,
      [email],
    );
    const row = res.rows[0];
    if (!row || !verifyPassword(password, row.password_hash)) {
      throw new HttpError(401, 'Invalid email or password');
    }
    await query('UPDATE members SET last_login_at = $2 WHERE id = $1', [row.id, now()]);
    const token = await createSession(row.id);
    sessionCookie(c, token);
    return c.json({
      member: {
        id: row.id,
        email,
        displayName: row.display_name,
        credits: Number(row.credits),
      },
    });
  } catch (e) {
    return jsonError(c, e);
  }
});

authRoutes.post('/api/account/logout', async (c) => {
  const token = c.req.header('authorization')?.replace(/^Bearer\s+/i, '') || undefined;
  // cookie cleared either way
  deleteCookie(c, 'xfilm_session', { path: '/' });
  if (token) await query('DELETE FROM member_sessions WHERE token_hash = $1', [sha256(token)]);
  return c.json({ ok: true });
});

authRoutes.get('/api/account/me', optionalMember, async (c) => {
  const member = c.get('member');
  if (!member) return c.json({ member: null });
  const bal = await query<{ credits: string }>(
    'SELECT credits::text AS credits FROM members WHERE id = $1',
    [member.memberId],
  );
  return c.json({
    member: {
      id: member.memberId,
      email: member.email,
      displayName: member.displayName,
      username: member.username,
      avatarUrl: member.avatarUrl,
      credits: Number(bal.rows[0]?.credits || 0),
    },
  });
});

/** Desktop PKCE: bind current web session to a pending connect challenge, mint one-time code. */
authRoutes.post('/api/connect/authorize', requireMember, async (c) => {
  try {
    const body = await c.req.json<{ state?: string; challenge?: string; device?: string; port?: number }>();
    const state = body.state?.trim();
    const challenge = body.challenge?.trim();
    const device = body.device?.trim() || null;
    const port = Number(body.port);
    if (!state || !challenge) throw new HttpError(400, 'state and challenge required');
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new HttpError(400, 'valid port required');

    const code = randomToken(24);
    const expires = now() + config.connectTtlMinutes * 60 * 1000;
    await query(
      `INSERT INTO connect_challenges (state, challenge, device, member_id, code_hash, created_at, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (state) DO UPDATE SET
         challenge = EXCLUDED.challenge,
         device = EXCLUDED.device,
         member_id = EXCLUDED.member_id,
         code_hash = EXCLUDED.code_hash,
         created_at = EXCLUDED.created_at,
         expires_at = EXCLUDED.expires_at,
         consumed_at = NULL`,
      [state, challenge, device, c.get('member')!.memberId, sha256(code), now(), expires],
    );

    const callback = `http://127.0.0.1:${port}/callback?state=${encodeURIComponent(state)}&code=${encodeURIComponent(code)}`;
    return c.json({ callback, resultUrl: `${config.frontUrl}/account/connect?result=connected` });
  } catch (e) {
    return jsonError(c, e);
  }
});

authRoutes.post('/api/connect/token', async (c) => {
  try {
    const body = await c.req.json<{ code?: string; verifier?: string }>();
    const code = body.code?.trim();
    const verifier = body.verifier?.trim();
    if (!code || !verifier) throw new HttpError(400, 'code and verifier required');

    const res = await query<{
      state: string;
      challenge: string;
      member_id: string;
      device: string | null;
      expires_at: string;
      consumed_at: string | null;
      code_hash: string | null;
    }>(
      `SELECT state, challenge, member_id, device, expires_at::text, consumed_at::text, code_hash
       FROM connect_challenges WHERE code_hash = $1`,
      [sha256(code)],
    );
    const row = res.rows[0];
    if (!row || !row.member_id) throw new HttpError(400, 'The sign-in expired.');
    if (row.consumed_at) throw new HttpError(400, 'The sign-in expired.');
    if (Number(row.expires_at) < now()) throw new HttpError(400, 'The sign-in expired.');

    const expected = createHash('sha256').update(verifier).digest('base64url');
    if (expected !== row.challenge) throw new HttpError(400, 'The sign-in expired.');

    await query('UPDATE connect_challenges SET consumed_at = $2 WHERE state = $1', [row.state, now()]);
    const minted = mintApiKey();
    await query(
      `INSERT INTO api_keys (id, member_id, token_hash, token_prefix, device, created_at)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [id('key'), row.member_id, minted.hash, minted.prefix, row.device, now()],
    );
    const member = await query<{ email: string }>(
      'SELECT email FROM members WHERE id = $1',
      [row.member_id],
    );
    return c.json({ token: minted.token, email: member.rows[0]?.email });
  } catch (e) {
    return jsonError(c, e);
  }
});

authRoutes.post('/api/connect/revoke', async (c) => {
  const auth = c.req.header('authorization');
  const bearer = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!bearer.startsWith('ofk_')) return c.json({ ok: true });
  await query(
    `UPDATE api_keys SET revoked_at = $2 WHERE token_hash = $1 AND revoked_at IS NULL`,
    [sha256(bearer), now()],
  );
  return c.json({ ok: true });
});
