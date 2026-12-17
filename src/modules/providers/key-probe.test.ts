import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { HttpError } from '../../lib/errors.ts';
import {
  checkPlatformKeyFormat,
  cleanPlatformKey,
  probePlatformKey,
} from './key-probe.ts';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test('cleanPlatformKey rejects short or whitespace keys without fetching', () => {
  let fetched = 0;
  globalThis.fetch = (async () => {
    fetched += 1;
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  assert.throws(() => cleanPlatformKey('short'), HttpError);
  assert.throws(() => cleanPlatformKey('has space in keyxx'), HttpError);
  assert.equal(fetched, 0);
});

test('checkPlatformKeyFormat rejects bad Azure / DashScope / MiMo shapes without fetching', () => {
  let fetched = 0;
  globalThis.fetch = (async () => {
    fetched += 1;
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  assert.throws(() => checkPlatformKeyFormat('azure', 'not-a-region:abcdefghi'), HttpError);
  assert.throws(() => checkPlatformKeyFormat('dashscope', 'evil.host:abcdefghi'), HttpError);
  assert.throws(() => checkPlatformKeyFormat('mimo', 'xk-not-valid-key'), HttpError);
  assert.throws(() => checkPlatformKeyFormat('tencent', 'missing-colon-secret'), HttpError);
  assert.equal(fetched, 0);
});

test('probePlatformKey format failure does not hit the network', async () => {
  let fetched = 0;
  globalThis.fetch = (async () => {
    fetched += 1;
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  await assert.rejects(() => probePlatformKey('openai', 'short'), (err: unknown) => {
    assert.ok(err instanceof HttpError);
    assert.equal(err.status, 400);
    return true;
  });
  assert.equal(fetched, 0);
});

test('probePlatformKey refuses to save on HTTP 401', async () => {
  let fetched = 0;
  globalThis.fetch = (async () => {
    fetched += 1;
    return new Response('unauthorized', { status: 401 });
  }) as typeof fetch;

  await assert.rejects(
    () => probePlatformKey('openai', 'sk-test-key-that-is-long-enough'),
    (err: unknown) => {
      assert.ok(err instanceof HttpError);
      assert.equal(err.status, 400);
      assert.match(err.message, /401|无效|权限/);
      return true;
    },
  );
  assert.equal(fetched, 1);
});

test('probePlatformKey returns cleaned key when upstream accepts it', async () => {
  globalThis.fetch = (async () => new Response('{"data":[]}', { status: 200 })) as typeof fetch;
  const key = await probePlatformKey('openai', '  sk-test-key-that-is-long-enough  ');
  assert.equal(key, 'sk-test-key-that-is-long-enough');
});

test('probePlatformKey accepts Azure region:key after voices/list 200', async () => {
  let url = '';
  globalThis.fetch = (async (input) => {
    url = String(input);
    return new Response('[]', { status: 200 });
  }) as typeof fetch;

  const key = await probePlatformKey('azure', 'eastus:abcdefghi012345678');
  assert.equal(key, 'eastus:abcdefghi012345678');
  assert.match(url, /eastus\.tts\.speech\.microsoft\.com/);
});
