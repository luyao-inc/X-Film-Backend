/**
 * Minimal Tencent TC3 + Volcengine OpenAPI HMAC signers for cloud media adapters.
 */
import { createHash, createHmac } from 'node:crypto';

function sha256Hex(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function hmac(key: Buffer | string, value: string): Buffer {
  return createHmac('sha256', key).update(value, 'utf8').digest();
}

export function buildTencentTc3Headers(input: {
  secretId: string;
  secretKey: string;
  host: string;
  service: string;
  region: string;
  action: string;
  version: string;
  body: string;
  timestamp?: number;
}): Record<string, string> {
  const timestamp = input.timestamp ?? Math.floor(Date.now() / 1000);
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10);
  const contentType = 'application/json; charset=utf-8';
  const canonicalHeaders =
    `content-type:${contentType}\nhost:${input.host}\nx-tc-action:${input.action.toLowerCase()}\n`;
  const signedHeaders = 'content-type;host;x-tc-action';
  const canonicalRequest = [
    'POST',
    '/',
    '',
    canonicalHeaders,
    signedHeaders,
    sha256Hex(input.body),
  ].join('\n');
  const credentialScope = `${date}/${input.service}/tc3_request`;
  const stringToSign = [
    'TC3-HMAC-SHA256',
    String(timestamp),
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');
  const secretDate = hmac(`TC3${input.secretKey}`, date);
  const secretService = hmac(secretDate, input.service);
  const secretSigning = hmac(secretService, 'tc3_request');
  const signature = createHmac('sha256', secretSigning).update(stringToSign, 'utf8').digest('hex');
  return {
    Authorization: `TC3-HMAC-SHA256 Credential=${input.secretId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    'Content-Type': contentType,
    Host: input.host,
    'X-TC-Action': input.action,
    'X-TC-Timestamp': String(timestamp),
    'X-TC-Version': input.version,
    'X-TC-Region': input.region,
  };
}

function volcUriEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
}

function canonicalQueryString(query: Record<string, string>): string {
  return Object.keys(query)
    .sort()
    .map((key) => `${volcUriEncode(key)}=${volcUriEncode(query[key] ?? '')}`)
    .join('&');
}

export function signVolcOpenApiRequest(input: {
  accessKeyId: string;
  secretAccessKey: string;
  method: string;
  host: string;
  path?: string;
  query: Record<string, string>;
  body: string;
  region: string;
  service: string;
}): { url: string; headers: Record<string, string> } {
  const datetime = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const shortDate = datetime.slice(0, 8);
  const path = input.path || '/';
  const host = input.host.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const body = input.body ?? '';
  const payloadHash = sha256Hex(body);
  const contentType = 'application/json';
  const headerEntries = [
    ['content-type', contentType],
    ['host', host],
    ['x-content-sha256', payloadHash],
    ['x-date', datetime],
  ].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const canonicalHeaders = `${headerEntries.map(([k, v]) => `${k}:${v}\n`).join('')}`;
  const signedHeaders = headerEntries.map(([k]) => k).join(';');
  const queryString = canonicalQueryString(input.query);
  const canonicalRequest = [
    input.method.toUpperCase(),
    path,
    queryString,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');
  const credentialScope = `${shortDate}/${input.region}/${input.service}/request`;
  const stringToSign = ['HMAC-SHA256', datetime, credentialScope, sha256Hex(canonicalRequest)].join(
    '\n',
  );
  const kDate = hmac(input.secretAccessKey, shortDate);
  const kRegion = hmac(kDate, input.region);
  const kService = hmac(kRegion, input.service);
  const kSigning = hmac(kService, 'request');
  const signature = createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');
  const authorization = `HMAC-SHA256 Credential=${input.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  const url = `https://${host}${path}${queryString ? `?${queryString}` : ''}`;
  return {
    url,
    headers: {
      Host: host,
      'Content-Type': contentType,
      'X-Date': datetime,
      'X-Content-Sha256': payloadHash,
      Authorization: authorization,
    },
  };
}
