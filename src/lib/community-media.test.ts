import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmFilesFromPayload, posterSha, rewriteTutorialMedia, shaFromMediaRef } from './community-media.ts';

const SHA = '52aa69542e45f8f6489871c9df8fc67130d55403bedf984d216634688faf8366';

test('shaFromMediaRef reads blob, CDN picture, and pictures/ paths', () => {
  assert.equal(shaFromMediaRef(SHA), SHA);
  assert.equal(shaFromMediaRef(`https://x-film-backend.onrender.com/library/community/v1/blobs/${SHA}`), SHA);
  assert.equal(shaFromMediaRef(`https://assets.openfilm.dev/films/openfilm/one-prompt/picture-${SHA}.jpg`), SHA);
  assert.equal(shaFromMediaRef(`pictures/${SHA}.jpg`), SHA);
  assert.equal(shaFromMediaRef('https://example.com/cover.jpg'), null);
});

test('posterSha prefers the stored poster digest', () => {
  assert.equal(posterSha({ poster: { sha256: SHA, size: 12 } }), SHA);
});

test('rewriteTutorialMedia points covers and pictures at this service', () => {
  const rewritten = rewriteTutorialMedia({
    cover: `https://assets.openfilm.dev/tutorials/openfilm/openfilm-overview/picture-${SHA}.jpg`,
    pictures: [{ path: `pictures/${SHA}.jpg`, url: `https://assets.openfilm.dev/tutorials/openfilm/x/picture-${SHA}.jpg` }],
  });
  assert.match(String(rewritten.cover), new RegExp(`/library/community/v1/blobs/${SHA}$`));
  assert.match(String((rewritten.pictures[0] as { url: string }).url), new RegExp(`/library/community/v1/blobs/${SHA}$`));
});

test('filmFilesFromPayload serves local blob URLs', () => {
  const files = filmFilesFromPayload({
    files: [{ path: 'film.html', bytes: 12, sha256: SHA, url: 'https://openfilm.dev/library/community/v1/blobs/' + SHA }],
  });
  assert.equal(files.length, 1);
  assert.match(files[0]!.url, new RegExp(`/library/community/v1/blobs/${SHA}$`));
});
