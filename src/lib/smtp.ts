/**
 * OTP email delivery:
 * - Prefer Resend HTTPS API when RESEND_API_KEY is set (works on Render free tier; SMTP ports are blocked there).
 * - Else AUTH LOGIN SMTP over STARTTLS (587) or implicit TLS (465) for local / paid hosts.
 */
import { connect as tlsConnect } from 'node:tls';
import { createConnection } from 'node:net';
import { config } from '../config.ts';

export function isSmtpConfigured(): boolean {
  return Boolean(config.resendApiKey) || Boolean(config.smtp.user && config.smtp.password);
}

function encodeSubject(subject: string): string {
  return `=?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`;
}

function otpEmailHtml(code: string): { subject: string; html: string } {
  const year = new Date().getFullYear();
  const font = `ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif`;
  const mono = `ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,'Liberation Mono','Courier New',monospace`;
  return {
    subject: `xfilm · 登录验证码`,
    html: `<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><meta name="color-scheme" content="dark"/><title>登录验证码</title></head>
<body style="margin:0;padding:0;background:#0a0a0a;color:#fafafa;font-family:${font};-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#0a0a0a;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;background:#111;border:1px solid #222;border-radius:12px;overflow:hidden;">
        <tr>
          <td style="padding:28px 28px 8px;border-bottom:1px solid #1f1f1f;">
            <span style="font-size:15px;font-weight:500;letter-spacing:-0.03em;color:#fafafa;">xfilm</span>
          </td>
        </tr>
        <tr>
          <td style="padding:28px;">
            <h1 style="margin:0 0 8px;font-size:20px;font-weight:600;letter-spacing:-0.03em;color:#fafafa;line-height:1.3;">登录验证</h1>
            <p style="margin:0 0 24px;font-size:14px;line-height:1.55;color:#a3a3a3;">使用下方验证码登录或注册 xfilm。</p>
            <p style="margin:0 0 10px;font-size:12px;font-weight:500;letter-spacing:0.06em;text-transform:uppercase;color:#737373;">验证码</p>
            <div style="background:#0a0a0a;border:1px solid #2a2a2a;border-radius:8px;padding:20px 16px;text-align:center;">
              <span style="font-family:${mono};font-size:32px;font-weight:600;letter-spacing:0.35em;color:#fafafa;padding-left:0.35em;">${code}</span>
            </div>
            <p style="margin:20px 0 0;font-size:13px;line-height:1.55;color:#737373;">验证码 10 分钟内有效。如非本人操作，请忽略此邮件。</p>
          </td>
        </tr>
        <tr>
          <td style="padding:16px 28px 22px;border-top:1px solid #1f1f1f;">
            <p style="margin:0;font-size:12px;color:#525252;text-align:left;">© ${year} xfilm</p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`,
  };
}

function fromAddress(): string {
  const email = config.smtp.fromEmail || (config.resendApiKey ? 'onboarding@resend.dev' : '');
  const name = config.smtp.fromName || 'xfilm';
  if (!email) throw new Error('SMTP_FROM_EMAIL (or Resend default onboarding@resend.dev) is required to send mail');
  return `${name} <${email}>`;
}

async function sendViaResend(to: string, code: string): Promise<void> {
  const { subject, html } = otpEmailHtml(code);
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${config.resendApiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      from: fromAddress(),
      to: [to],
      subject,
      html,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = await res.json().catch(() => ({})) as { message?: string; name?: string; id?: string };
  if (!res.ok) {
    const detail = body.message || body.name || `HTTP ${res.status}`;
    throw new Error(`Resend 发信失败: ${detail}`);
  }
  process.stdout.write(`[mail] resend ok id=${body.id ?? '?'} to=${to}\n`);
}

class SmtpSession {
  private socket: import('node:net').Socket | import('node:tls').TLSSocket;
  private buffer = '';

  constructor(socket: import('node:net').Socket | import('node:tls').TLSSocket) {
    this.socket = socket;
  }

  static async connect(host: string, port: number, implicitTls: boolean): Promise<SmtpSession> {
    const socket = await new Promise<import('node:net').Socket | import('node:tls').TLSSocket>((resolve, reject) => {
      const onError = (err: Error) => reject(err);
      if (implicitTls) {
        const s = tlsConnect({ host, port, servername: host }, () => {
          s.off('error', onError);
          resolve(s);
        });
        s.once('error', onError);
      } else {
        const s = createConnection({ host, port }, () => {
          s.off('error', onError);
          resolve(s);
        });
        s.once('error', onError);
      }
    });
    socket.setEncoding('utf8');
    return new SmtpSession(socket);
  }

  private readLine(): Promise<string> {
    return new Promise((resolve, reject) => {
      const tryRead = () => {
        const idx = this.buffer.indexOf('\n');
        if (idx >= 0) {
          const line = this.buffer.slice(0, idx).replace(/\r$/, '');
          this.buffer = this.buffer.slice(idx + 1);
          resolve(line);
          return;
        }
        const onData = (chunk: string) => {
          this.buffer += chunk;
          const i = this.buffer.indexOf('\n');
          if (i >= 0) {
            this.socket.off('data', onData);
            this.socket.off('error', onError);
            const line = this.buffer.slice(0, i).replace(/\r$/, '');
            this.buffer = this.buffer.slice(i + 1);
            resolve(line);
          }
        };
        const onError = (err: Error) => {
          this.socket.off('data', onData);
          reject(err);
        };
        this.socket.on('data', onData);
        this.socket.once('error', onError);
      };
      tryRead();
    });
  }

  private async expect(code: number): Promise<string> {
    let last = '';
    for (;;) {
      const line = await this.readLine();
      last = line;
      if (line.length >= 4 && line[3] === '-') continue;
      const got = Number(line.slice(0, 3));
      if (got !== code) throw new Error(`SMTP expected ${code}, got: ${line}`);
      return last;
    }
  }

  async command(cmd: string, expectCode: number): Promise<string> {
    this.socket.write(`${cmd}\r\n`);
    return this.expect(expectCode);
  }

  writeRaw(data: string): void {
    this.socket.write(data);
  }

  async upgradeTls(host: string): Promise<void> {
    const plain = this.socket as import('node:net').Socket;
    const secure = await new Promise<import('node:tls').TLSSocket>((resolve, reject) => {
      const s = tlsConnect({ socket: plain, host, servername: host }, () => resolve(s));
      s.once('error', reject);
    });
    secure.setEncoding('utf8');
    this.socket = secure;
    this.buffer = '';
  }

  end(): void {
    try {
      this.socket.end();
    } catch {
      /* ignore */
    }
  }
}

async function sendViaSmtp(to: string, code: string): Promise<void> {
  const cfg = config.smtp;
  const { subject, html } = otpEmailHtml(code);
  const message = [
    `From: ${fromAddress()}`,
    `To: ${to}`,
    `Subject: ${encodeSubject(subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    html,
  ].join('\r\n');

  const implicitTls = cfg.port === 465;
  const session = await SmtpSession.connect(cfg.host, cfg.port, implicitTls);
  try {
    await session.expect(220);
    await session.command('EHLO xfilm.local', 250);
    if (!implicitTls) {
      await session.command('STARTTLS', 220);
      await session.upgradeTls(cfg.host);
      await session.command('EHLO xfilm.local', 250);
    }
    await session.command('AUTH LOGIN', 334);
    await session.command(Buffer.from(cfg.user, 'utf8').toString('base64'), 334);
    await session.command(Buffer.from(cfg.password, 'utf8').toString('base64'), 235);
    await session.command(`MAIL FROM:<${cfg.fromEmail}>`, 250);
    await session.command(`RCPT TO:<${to}>`, 250);
    await session.command('DATA', 354);
    session.writeRaw(`${message}\r\n.\r\n`);
    await session.expect(250);
    await session.command('QUIT', 221).catch(() => undefined);
  } finally {
    session.end();
  }
}

export async function sendVerificationEmail(to: string, code: string): Promise<void> {
  if (config.resendApiKey) {
    await sendViaResend(to, code);
    return;
  }
  if (config.smtp.user && config.smtp.password) {
    await sendViaSmtp(to, code);
    return;
  }
  process.stdout.write(`[mail] not configured — code for ${to}: ${code}\n`);
}
