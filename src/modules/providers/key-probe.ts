/**
 * Admin platform-key save gate: format check (desktop cleanKey / checkKey parity)
 * then a cheap upstream auth probe. Failures throw HttpError and must not write DB.
 */
import { createHash, createHmac } from 'node:crypto';
import { HttpError } from '../../lib/errors.ts';

const PROBE_MS = 10_000;

export function cleanPlatformKey(value: unknown): string {
  const key = typeof value === 'string' ? value.trim() : '';
  if (key.length < 8 || key.length > 512 || /[\s\u0000-\u001f\u007f]/.test(key)) {
    throw new HttpError(400, 'That does not look like an API key: paste the whole key, on its own.');
  }
  return key;
}

function parseShaped(
  raw: string,
  shape: RegExp,
): { secret: string; account: Record<string, string> } {
  const found = shape.exec(raw);
  if (!found?.groups || typeof found.groups.key !== 'string') {
    return { secret: raw, account: {} };
  }
  const account: Record<string, string> = {};
  for (const [name, part] of Object.entries(found.groups)) {
    if (name !== 'key' && typeof part === 'string' && part) account[name] = part;
  }
  return { secret: found.groups.key, account };
}

function checkDashscopeAccount(account: Record<string, string>) {
  if (!account.host) return;
  let url: URL;
  try {
    url = new URL(`https://${account.host}/api/v1`);
  } catch {
    throw new HttpError(400, 'Use a DashScope HTTPS API host or its native /api/v1 address.');
  }
  const publicHost = /^dashscope(?:-intl|-us)?\.aliyuncs\.com$/.test(url.hostname);
  const workspace = /^[a-z0-9-]+\.(?:cn|ap|us)-[a-z0-9-]+\.maas\.aliyuncs\.com$/.test(url.hostname);
  if (
    url.protocol !== 'https:' ||
    (!publicHost && !workspace) ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname.replace(/\/+$/, '') !== '/api/v1'
  ) {
    throw new HttpError(400, 'Use a DashScope HTTPS API host or its native /api/v1 address.');
  }
}

function checkAzureAccount(account: Record<string, string>) {
  const region = (account.region || '').toLowerCase();
  if (!region || !/^[a-z0-9]+$/.test(region)) {
    throw new HttpError(400, 'Azure needs a region + key (e.g. eastus:…).');
  }
}

/** Provider-specific shape / pattern checks before any network call. */
export function checkPlatformKeyFormat(provider: string, raw: string): void {
  switch (provider) {
    case 'azure': {
      const { secret, account } = parseShaped(raw, /^(?<region>[a-z0-9]+):(?<key>.{8,})$/i);
      checkAzureAccount(account);
      if (secret.length < 8) throw new HttpError(400, 'Azure needs a region + key (e.g. eastus:…).');
      return;
    }
    case 'dashscope': {
      const { secret, account } = parseShaped(raw, /^(?<host>[^:]*):(?<key>.*)$/);
      checkDashscopeAccount(account);
      if (!/^[a-z0-9._-]{8,}$/i.test(secret)) {
        throw new HttpError(400, 'Enter a valid DashScope API key.');
      }
      return;
    }
    case 'mimo': {
      if (!/^(?<key>(?<plan>tp|sk)-.*)$/.test(raw)) {
        throw new HttpError(400, 'A MiMo key starts with tp- or sk-.');
      }
      return;
    }
    case 'tencent': {
      const colon = raw.indexOf(':');
      if (colon <= 0 || colon === raw.length - 1) {
        throw new HttpError(400, 'Tencent key must be SecretId:SecretKey.');
      }
      return;
    }
    default:
      return;
  }
}

type ProbeResult = { ok: true } | { ok: false; message: string };

function signal() {
  return AbortSignal.timeout(PROBE_MS);
}

function bearer(key: string): Record<string, string> {
  return { authorization: `Bearer ${key}` };
}

function networkMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/aborted|timeout|TimeoutError/i.test(msg)) return '无法连接供应商（超时）';
  if (/fetch failed|ECONNREFUSED|ENOTFOUND|ECONNRESET|certificate/i.test(msg)) {
    return '无法连接供应商（网络错误）';
  }
  return `无法连接供应商：${msg.slice(0, 120)}`;
}

async function classify(res: Response, label: string): Promise<ProbeResult> {
  if (res.ok) return { ok: true };
  if (res.status === 401 || res.status === 403) {
    return { ok: false, message: `${label}：密钥无效或无权限（HTTP ${res.status}）` };
  }
  const detail = (await res.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 120);
  return {
    ok: false,
    message: `${label}：HTTP ${res.status}${detail ? ` · ${detail}` : ''}`,
  };
}

/** Auth reachable even when the resource id is missing (non-401/403). */
async function authReachable(res: Response, label: string): Promise<ProbeResult> {
  if (res.status === 401 || res.status === 403) {
    return { ok: false, message: `${label}：密钥无效或无权限（HTTP ${res.status}）` };
  }
  return { ok: true };
}

async function getModels(url: string, headers: Record<string, string>, label: string): Promise<ProbeResult> {
  try {
    const res = await fetch(url, { method: 'GET', signal: signal(), headers });
    return classify(res, label);
  } catch (e) {
    return { ok: false, message: networkMessage(e) };
  }
}

function dashscopeParts(raw: string): { host: string; key: string } {
  const colon = raw.indexOf(':');
  if (colon <= 0) return { host: 'dashscope.aliyuncs.com', key: raw };
  const host = raw.slice(0, colon).trim();
  const key = raw.slice(colon + 1).trim();
  if (!host || !key) return { host: 'dashscope.aliyuncs.com', key: raw };
  return { host, key };
}

function azureParts(raw: string): { region: string; key: string } {
  const colon = raw.indexOf(':');
  if (colon <= 0) return { region: 'eastus', key: raw };
  return {
    region: raw.slice(0, colon).trim().toLowerCase(),
    key: raw.slice(colon + 1).trim(),
  };
}

function tencentParts(raw: string): { secretId: string; secretKey: string } {
  const colon = raw.indexOf(':');
  return {
    secretId: raw.slice(0, colon),
    secretKey: raw.slice(colon + 1),
  };
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function hmac(key: Buffer | string, value: string): Buffer {
  return createHmac('sha256', key).update(value, 'utf8').digest();
}

function tencentTc3Headers(secretId: string, secretKey: string, body: string) {
  const host = 'tts.tencentcloudapi.com';
  const service = 'tts';
  const region = 'ap-guangzhou';
  const action = 'TextToVoice';
  const version = '2019-08-23';
  const timestamp = Math.floor(Date.now() / 1000);
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10);
  const contentType = 'application/json; charset=utf-8';
  const canonicalHeaders =
    `content-type:${contentType}\nhost:${host}\nx-tc-action:${action.toLowerCase()}\n`;
  const signedHeaders = 'content-type;host;x-tc-action';
  const canonicalRequest = ['POST', '/', '', canonicalHeaders, signedHeaders, sha256Hex(body)].join(
    '\n',
  );
  const credentialScope = `${date}/${service}/tc3_request`;
  const stringToSign = ['TC3-HMAC-SHA256', String(timestamp), credentialScope, sha256Hex(canonicalRequest)].join(
    '\n',
  );
  const secretDate = hmac(`TC3${secretKey}`, date);
  const secretService = hmac(secretDate, service);
  const secretSigning = hmac(secretService, 'tc3_request');
  const signature = createHmac('sha256', secretSigning).update(stringToSign, 'utf8').digest('hex');
  return {
    Authorization: `TC3-HMAC-SHA256 Credential=${secretId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    'Content-Type': contentType,
    Host: host,
    'X-TC-Action': action,
    'X-TC-Timestamp': String(timestamp),
    'X-TC-Version': version,
    'X-TC-Region': region,
  };
}

async function probeMinimax(apiKey: string): Promise<ProbeResult> {
  try {
    const res = await fetch('https://api.minimaxi.com/v1/get_voice', {
      method: 'POST',
      signal: signal(),
      headers: { 'Content-Type': 'application/json', ...bearer(apiKey) },
      body: JSON.stringify({ voice_type: 'voice_cloning' }),
    });
    const text = await res.text().catch(() => '');
    if (!res.ok) return classify(new Response(text, { status: res.status }), 'MiniMax');
    try {
      const body = JSON.parse(text) as { base_resp?: { status_code?: number; status_msg?: string } };
      const code = body.base_resp?.status_code ?? 0;
      if (code === 0) return { ok: true };
      const msg = body.base_resp?.status_msg ?? '';
      const hint = code === 1004 ? '（鉴权失败，检查 Key）' : '';
      return {
        ok: false,
        message: `MiniMax：base_resp ${code}${msg ? ` · ${msg.slice(0, 80)}` : ''}${hint}`,
      };
    } catch {
      return { ok: true };
    }
  } catch (e) {
    return { ok: false, message: networkMessage(e) };
  }
}

async function probeDoubao(apiKey: string): Promise<ProbeResult> {
  try {
    const res = await fetch('https://openspeech.bytedance.com/api/v3/auc/bigmodel/submit', {
      method: 'POST',
      signal: signal(),
      headers: {
        'Content-Type': 'application/json',
        'X-Api-Key': apiKey,
        'X-Api-Resource-Id': 'volc.seedasr.auc',
        'X-Api-Request-Id': globalThis.crypto.randomUUID(),
        'X-Api-Sequence': '-1',
      },
      body: JSON.stringify({
        user: { uid: 'xfilm-admin-probe' },
        audio: { data: '', format: 'mp3' },
        request: { model_name: 'bigmodel' },
      }),
    });
    const statusCode = res.headers.get('X-Api-Status-Code') ?? '';
    // Empty audio → business error when auth + resource are OK.
    if (res.ok || statusCode === '45000001' || statusCode === '45000002') return { ok: true };
    if (res.status === 401 || res.status === 403) {
      return { ok: false, message: `Doubao：密钥无效或无权限（HTTP ${res.status}）` };
    }
    const detail = (await res.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 120);
    return {
      ok: false,
      message: `Doubao：HTTP ${res.status}${detail ? ` · ${detail}` : ''}`,
    };
  } catch (e) {
    return { ok: false, message: networkMessage(e) };
  }
}

async function probeTencent(apiKey: string): Promise<ProbeResult> {
  const { secretId, secretKey } = tencentParts(apiKey);
  const body = JSON.stringify({
    Text: '测',
    SessionId: globalThis.crypto.randomUUID(),
    VoiceType: 101001,
    Codec: 'mp3',
  });
  try {
    const headers = tencentTc3Headers(secretId, secretKey, body);
    const res = await fetch('https://tts.tencentcloudapi.com', {
      method: 'POST',
      signal: signal(),
      headers,
      body,
    });
    const text = await res.text().catch(() => '');
    if (!res.ok) return classify(new Response(text, { status: res.status }), 'Tencent');
    try {
      const json = JSON.parse(text) as { Response?: { Error?: { Code?: string; Message?: string } } };
      const err = json.Response?.Error;
      if (err?.Code && /AuthFailure|UnauthorizedOperation|SecretId|Signature/i.test(err.Code)) {
        return {
          ok: false,
          message: `Tencent：鉴权失败 · ${err.Message || err.Code}`.slice(0, 160),
        };
      }
    } catch {
      /* non-JSON 2xx still counts */
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, message: networkMessage(e) };
  }
}

async function runProbe(provider: string, apiKey: string): Promise<ProbeResult> {
  switch (provider) {
    case 'openai':
      return getModels('https://api.openai.com/v1/models', bearer(apiKey), 'OpenAI');
    case 'openrouter':
      return getModels('https://openrouter.ai/api/v1/models', bearer(apiKey), 'OpenRouter');
    case 'deepseek':
      return getModels('https://api.deepseek.com/v1/models', bearer(apiKey), 'DeepSeek');
    case 'groq':
      return getModels('https://api.groq.com/openai/v1/models', bearer(apiKey), 'Groq');
    case 'mimo':
      return getModels(
        `${(process.env.MIMO_BASE_URL || 'https://api.xiaomimimo.com/v1').replace(/\/$/, '')}/models`,
        bearer(apiKey),
        'MiMo',
      );
    case 'google':
      return getModels(
        `https://generativelanguage.googleapis.com/v1beta/models?pageSize=1&key=${encodeURIComponent(apiKey)}`,
        {},
        'Google',
      );
    case 'elevenlabs':
      return getModels('https://api.elevenlabs.io/v1/user', { 'xi-api-key': apiKey }, 'ElevenLabs');
    case 'cartesia':
      try {
        const res = await fetch('https://api.cartesia.ai/voices?limit=1', {
          method: 'GET',
          signal: signal(),
          headers: {
            'X-API-Key': apiKey,
            'Cartesia-Version': '2024-06-10',
          },
        });
        return classify(res, 'Cartesia');
      } catch (e) {
        return { ok: false, message: networkMessage(e) };
      }
    case 'inworld':
      return getModels(
        'https://api.inworld.ai/voices/v1/voices',
        { Authorization: `Basic ${apiKey}` },
        'Inworld',
      );
    case 'azure': {
      const { region, key } = azureParts(apiKey);
      try {
        const res = await fetch(
          `https://${region}.tts.speech.microsoft.com/cognitiveservices/voices/list`,
          {
            method: 'GET',
            signal: signal(),
            headers: { 'Ocp-Apim-Subscription-Key': key },
          },
        );
        return classify(res, 'Azure');
      } catch (e) {
        return { ok: false, message: networkMessage(e) };
      }
    }
    case 'dashscope': {
      const { host, key } = dashscopeParts(apiKey);
      return getModels(`https://${host}/api/v1/models?page_size=1&page_no=1`, bearer(key), 'DashScope');
    }
    case 'volcengine':
      return getModels(
        `${(process.env.VOLCENGINE_ARK_BASE_URL || 'https://ark.cn-beijing.volces.com/api/v3').replace(/\/$/, '')}/models`,
        bearer(apiKey),
        'Volcengine',
      );
    case 'doubao':
      return probeDoubao(apiKey);
    case 'fal':
      try {
        const res = await fetch('https://api.fal.ai/v1/models?limit=1', {
          method: 'GET',
          signal: signal(),
          headers: { Authorization: `Key ${apiKey}` },
        });
        return classify(res, 'fal');
      } catch (e) {
        return { ok: false, message: networkMessage(e) };
      }
    case 'sand':
      try {
        const root = (process.env.SAND_API_URL || process.env.SANDAI_BASE_URL || 'https://api.sandai.cn').replace(
          /\/$/,
          '',
        );
        const res = await fetch(`${root}/v2/generations/1`, {
          method: 'GET',
          signal: signal(),
          headers: bearer(apiKey),
        });
        return authReachable(res, 'Sand');
      } catch (e) {
        return { ok: false, message: networkMessage(e) };
      }
    case 'pexels':
      return getModels('https://api.pexels.com/v1/collections?per_page=1', { Authorization: apiKey }, 'Pexels');
    case 'pixabay':
      try {
        const params = new URLSearchParams({ key: apiKey, q: 'sky', per_page: '3' });
        const res = await fetch(`https://pixabay.com/api/?${params}`, { method: 'GET', signal: signal() });
        return classify(res, 'Pixabay');
      } catch (e) {
        return { ok: false, message: networkMessage(e) };
      }
    case 'brave':
      try {
        const res = await fetch('https://api.search.brave.com/res/v1/web/search?q=xfilm&count=1', {
          method: 'GET',
          signal: signal(),
          headers: { 'X-Subscription-Token': apiKey, Accept: 'application/json' },
        });
        return classify(res, 'Brave');
      } catch (e) {
        return { ok: false, message: networkMessage(e) };
      }
    case 'tavily':
      try {
        const res = await fetch('https://api.tavily.com/search', {
          method: 'POST',
          signal: signal(),
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ api_key: apiKey, query: 'xfilm', search_depth: 'basic', max_results: 1 }),
        });
        return classify(res, 'Tavily');
      } catch (e) {
        return { ok: false, message: networkMessage(e) };
      }
    case 'unsplash':
      return getModels(
        'https://api.unsplash.com/search/photos?query=sky&per_page=1',
        { Authorization: `Client-ID ${apiKey}` },
        'Unsplash',
      );
    case 'coverr':
      return getModels(
        'https://api.coverr.co/videos?query=nature&page_size=1',
        { Authorization: `Bearer ${apiKey}` },
        'Coverr',
      );
    case 'freesound':
      try {
        const params = new URLSearchParams({
          query: 'wind',
          page_size: '1',
          fields: 'id',
          token: apiKey,
        });
        const res = await fetch(`https://freesound.org/apiv2/search/text/?${params}`, {
          method: 'GET',
          signal: signal(),
        });
        return classify(res, 'FreeSound');
      } catch (e) {
        return { ok: false, message: networkMessage(e) };
      }
    case 'minimax':
      return probeMinimax(apiKey);
    case 'mureka':
      return getModels('https://api.mureka.ai/v1/account/billing', bearer(apiKey), 'Mureka');
    case 'tencent':
      return probeTencent(apiKey);
    default:
      return { ok: false, message: `该供应商暂不支持连通性校验：${provider}` };
  }
}

/**
 * Validate format then probe the vendor. Throws HttpError on failure.
 * On success the cleaned key is returned for storage.
 */
export async function probePlatformKey(provider: string, apiKey: unknown): Promise<string> {
  const cleaned = cleanPlatformKey(apiKey);
  checkPlatformKeyFormat(provider, cleaned);
  const result = await runProbe(provider, cleaned);
  if (!result.ok) throw new HttpError(400, result.message);
  return cleaned;
}
