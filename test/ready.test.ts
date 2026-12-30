import assert from 'node:assert/strict';
import { test, vi } from 'vitest';

import type { Voice } from '../src/api/client';
import { readyOffer } from '../src/core/ready';

const voice = (id: string, label: string): Voice =>
  ({ id, label, name: label, description: '', gender: null, changed: false, sample: `/v1/voices/${id}/sample.opus` });
const VOICES = [voice('anna', 'Анна'), voice('borys', 'Борис'), voice('taras', 'Тарас')];

/** A server whose video is voiced in these shares; asked: what was asked of it. */
function server(shares: Record<string, number> | Error, offer: object = {}) {
  const asked: string[] = [];
  return {
    asked,
    async voiced(url: string) {
      asked.push('voiced ' + url);
      if (shares instanceof Error) throw shares;
      return { video_key: 'k1', voices: shares, ...offer };
    },
    async voices() {
      asked.push('voices');
      return VOICES;
    },
  };
}

test('a video ready in other voices: they are offered by name with their samples, and the viewer\'s own voice is named', async () => {
  const api = server({ borys: 1, anna: 0.87, gone: 0.9, taras: 0.2 });
  assert.deepEqual(await readyOffer(api, 'https://v/1', { voice: 'taras', mode: '' }, undefined), {
    ready: [{ voice: 'borys', share: 1, label: 'Борис', sample: '/v1/voices/borys/sample.opus' },
      { voice: 'anna', share: 0.87, label: 'Анна', sample: '/v1/voices/anna/sample.opus' }], // «gone» is no voice now
    own: 'Тарас',
  });
  assert.deepEqual(api.asked, ['voiced https://v/1', 'voices']);
});

test('nothing is offered, and the voices are not asked for, when no other voice is ready or the viewer\'s own is', async () => {
  for (const shares of [{}, { anna: 0.5 }, { anna: 1, taras: 0.9 }] as Record<string, number>[]) {
    const api = server(shares);
    assert.deepEqual(await readyOffer(api, 'u', { voice: 'taras', mode: 'one' }, undefined), { ready: [], own: '' });
    assert.deepEqual(api.asked, ['voiced u']);
  }
});

test('the server is not asked at all after an answer for this video or when the speakers are to be told apart', async () => {
  const api = server({ anna: 1 });
  assert.equal((await readyOffer(api, 'u', { voice: 'taras', mode: '' }, 'anna')).ready.length, 0); // took «anna» then
  assert.equal((await readyOffer(api, 'u', { voice: 'taras', mode: '' }, '')).ready.length, 0); // chose their own then
  assert.equal((await readyOffer(api, 'u', { voice: 'taras', mode: 'two' }, undefined)).ready.length, 0);
  assert.equal((await readyOffer(api, 'u', { voice: 'taras', mode: 'each' }, undefined)).ready.length, 0);
  assert.deepEqual(api.asked, []);
});

test('audit 8 · a viewer with no voice of their own is asked nothing: the video is heard as the server has it', async () => {
  const api = server({ anna: 1 });
  assert.deepEqual(await readyOffer(api, 'u', { voice: '', mode: '' }, undefined), { ready: [], own: '' });
  assert.deepEqual(api.asked, []);
});

test('a server that cannot be asked offers nothing: the voice-over starts as it would', async () => {
  assert.deepEqual(await readyOffer(server(new Error('HTTP 404')), 'u', { voice: 'taras', mode: '' }, undefined), { ready: [], own: '' });
});

test('full audit 98 · a server slow to say what is ready is not waited for: the voice-over starts after three seconds', async () => {
  vi.useFakeTimers();
  const api = { voiced: () => new Promise<never>(() => {}), voices: async () => VOICES };
  const offer = readyOffer(api, 'https://v/1', { voice: 'taras', mode: '' }, undefined);
  await vi.advanceTimersByTimeAsync(3000);
  assert.deepEqual(await offer, { ready: [], own: '' });
  vi.useRealTimers();
});

test('a viewer without a node: the ready voices by the server\'s names, voicing anew in the offered voices and not in their own', async () => {
  const offered = (id: string, label: string) => ({ id, label, gender: null, sample: `/v1/audio/${id}.opus` });
  const ready = [offered('dub:1', 'Диктор')]; // not in the voice list
  const anew = [offered('male-anew', 'Чоловічий')];
  const api = server({ 'dub:1': 1 }, { ready, anew });
  assert.deepEqual(await readyOffer(api, 'u', { voice: 'taras', mode: '' }, undefined),
    { ready: [{ voice: 'dub:1', share: 1, label: 'Диктор', sample: '/v1/audio/dub:1.opus' }], own: '', anew, refused: null });
  assert.deepEqual(api.asked, ['voiced u']); // the server named them all
  const refused = server({}, { ready, anew, anew_refused: 'Ліміт вичерпано' });
  assert.deepEqual(await readyOffer(refused, 'u', { voice: 'taras', mode: '' }, undefined),
    { ready: [{ voice: 'dub:1', share: 1, label: 'Диктор', sample: '/v1/audio/dub:1.opus' }], own: '', anew: [], refused: 'Ліміт вичерпано' });
  const mine = server({ taras: 1 }, { ready: [offered('taras', 'Тарас'), ...ready] });
  assert.deepEqual(await readyOffer(mine, 'u', { voice: 'taras', mode: '' }, undefined), { ready: [], own: '' });
});
