import assert from 'node:assert/strict';
import { test } from 'vitest';

import { youtubeAdapter } from '../src/adapters/youtube/index';
import { header } from '../src/meta';

const at = (hostname: string) => youtubeAdapter.match({ hostname } as Location);

test('YouTube\'s pages are the adapter\'s, other sites not', () => {
  for (const host of ['www.youtube.com', 'm.youtube.com', 'youtube.com', 'music.youtube.com']) assert.equal(at(host), true, host);
  for (const host of ['notyoutube.com', 'youtube.com.example.org', 'example.org']) assert.equal(at(host), false, host);
});

test('audit 11 · the header keeps the script off YouTube Music and YouTube Studio, and off nothing else', () => {
  const lines = (field: string) => header.split('\n').filter((l) => l.startsWith(`// @${field} `)).map((l) => l.split(/\s+/)[2]);
  assert.deepEqual(lines('match'), ['*://*.youtube.com/*', '__VOXARBOR_SERVER__/panel/install*']);
  assert.deepEqual(lines('exclude'), ['*://music.youtube.com/*', '*://studio.youtube.com/*']);
});
