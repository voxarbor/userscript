import assert from 'node:assert/strict';
import { afterEach, test, vi } from 'vitest';

import type { HttpRequest } from '../src/platform/gm';
import { installAudio } from './fake_audio';
import { fake, installDom } from './fake_dom';

vi.mock('../src/adapters/youtube/index', () => ({
  youtubeAdapter: {
    match: () => true,
    getVideo: () => document.querySelector('video'),
    getVideoUrl: () => 'https://www.youtube.com/watch?v=abcdefghijk',
    ukrainianDub: () => false,
    live: () => !!(globalThis as { vxLive?: boolean }).vxLive,
    mountControls: (buttons: HTMLElement[]) => document.body.append(...buttons),
    wantsRemount: () => false,
    onNavigate: () => {},
    inAd: () => false,
  },
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function page() {
  vi.useFakeTimers();
  const doc = installDom();
  installAudio();
  doc.found.video = Object.assign(doc.createElement('video'), { paused: false, currentTime: 0, volume: 1 });
  doc.body.append(doc.found.video);
  const values = new Map([['settings', JSON.stringify({ token: 'old', account: 'А', voice: 'Speaker_53' })]]);
  const sent: HttpRequest[] = [];
  let duringRead: (() => void) | undefined;
  vi.stubGlobal('location', new URL('https://www.youtube.com/watch?v=abcdefghijk'));
  vi.stubGlobal('window', { addEventListener: () => {} });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('GM', {
    getValue: async (key: string) => {
      const value = values.get(key);
      if (key === 'connection') duringRead?.();
      return value;
    },
    setValue: async (key: string, value: string) => { values.set(key, value); },
    xmlHttpRequest: (request: HttpRequest) => { sent.push(request); },
  });
  await import('../src/main');
  await vi.advanceTimersByTimeAsync(0);
  const answer = (request: HttpRequest, body: object, status = 200) =>
    request.onload({ status, responseText: JSON.stringify(body), response: null });
  const toggle = () => doc.body.all('button').find((b) => b.dataset.vot === 'main')!.fire('click');
  const open = () => sent.filter((r) => r.method === 'POST' && r.url.endsWith('/v1/videos'));
  const asked = (path: string) => sent.filter((r) => r.url.includes(path));
  // what the settings window asks about the page's video; by default nothing is offered
  const about = async (offer: object = {}) => {
    for (const r of asked('/v1/voiced?')) answer(r, { video_key: 'k1', voices: {}, ...offer });
    await vi.advanceTimersByTimeAsync(1);
  };
  return { about, answer, asked, doc, open, sent, toggle, onConnectionRead: (run: () => void) => { duringRead = run; } };
}

test('№54 · «Озвучити новим» передає switch=true у першому POST з власним голосом', async () => {
  const p = await page();
  p.toggle();
  p.answer(p.sent[0]!, { voices: { anna: 1 } });
  await vi.advanceTimersByTimeAsync(0);
  p.answer(p.sent[1]!, [
    { id: 'anna', label: 'Анна', sample: '/anna' },
    { id: 'Speaker_53', label: 'Мій голос', sample: '/own' },
  ]);
  await vi.advanceTimersByTimeAsync(0);
  assert.equal(p.open().length, 0);
  fake(p.doc.body.all('button').find((b) => b.textContent.startsWith('Озвучити новим:'))).fire('click');
  await vi.advanceTimersByTimeAsync(0);
  const body = JSON.parse(p.open()[0]!.data!);
  assert.deepEqual([body.voice, body.switch], ['Speaker_53', true]);
  p.toggle(); // зупинити озвучку, доки відкриття ще триває
  p.toggle(); // рішення вже збережено, повторно перемикати голос не треба
  await vi.advanceTimersByTimeAsync(1);
  assert.equal(JSON.parse(p.open()[1]!.data!).switch, false);
});

test('№33 · після 401 від старого підключення вкладка перечитує GM.* і відкриває відео з новим', async () => {
  const p = await page();
  p.toggle();
  p.answer(p.sent[0]!, { voices: {} });
  await vi.advanceTimersByTimeAsync(1);
  assert.equal(p.open()[0]?.headers.Authorization, 'Bearer old');

  const { scriptManager } = await import('../src/platform/gm');
  const { SettingsStore } = await import('../src/settings/store');
  const other = new SettingsStore((await scriptManager())!);
  Object.assign(other.current, { token: 'new', account: 'Б' });
  other.saveConnection();
  p.answer(p.open()[0]!, {}, 401);
  await vi.advanceTimersByTimeAsync(2);
  assert.equal(p.open()[1]?.headers.Authorization, 'Bearer new');
  assert.equal(new SettingsStore((await scriptManager())!).current.token, 'new');
});

test('№33 · обробник 401 не стирає підключення, збережене після читання старого', async () => {
  const p = await page();
  p.toggle();
  p.answer(p.sent[0]!, { voices: {} });
  await vi.advanceTimersByTimeAsync(1);
  const { scriptManager } = await import('../src/platform/gm');
  const { SettingsStore } = await import('../src/settings/store');
  const other = new SettingsStore((await scriptManager())!);
  p.onConnectionRead(() => {
    p.onConnectionRead(() => {});
    Object.assign(other.current, { token: 'new', account: 'Б' });
    other.saveConnection();
  });
  p.answer(p.open()[0]!, {}, 401);
  await vi.advanceTimersByTimeAsync(2);
  assert.equal(new SettingsStore((await scriptManager())!).current.token, 'new');
});

test('picking a model before playback switches once on the next start', async () => {
  const p = await page();
  const button = (text: string) => p.doc.body.all('button').find((b) => b.textContent === text)!;
  p.doc.body.all('button').find((b) => b.dataset.vot === 'main')!.fire('contextmenu');
  button('Голоси').fire('click');
  await p.about();
  p.answer(p.asked('/v1/voices')[0]!, [{ id: 'even', label: 'Even · FireRedTTS3', model: 'fireredtts3', name: 'Even' }]);
  await vi.advanceTimersByTimeAsync(1);
  button('Even').fire('click');
  button('✕').fire('click');
  p.toggle();
  await vi.advanceTimersByTimeAsync(1);
  assert.deepEqual(p.open().map((r) => JSON.parse(r.data!).switch), [true]);
  assert.equal(JSON.parse(p.open()[0]!.data!).voice, 'even');
  p.toggle();
  p.toggle();
  await vi.advanceTimersByTimeAsync(1);
  assert.deepEqual(p.open().map((r) => JSON.parse(r.data!).switch), [true, false]);
});

test('picking a dub before playback voices this video with it and keeps the person’s own voice', async () => {
  const p = await page();
  const button = (text: string) => p.doc.body.all('button').find((b) => b.textContent === text)!;
  p.doc.body.all('button').find((b) => b.dataset.vot === 'main')!.fire('contextmenu');
  button('Голоси').fire('click');
  await p.about();
  p.answer(p.asked('/v1/voices')[0]!, [{ id: 'dub:0123456789ab', label: 'Диктор · FireRedTTS3', name: 'Диктор' }]);
  await vi.advanceTimersByTimeAsync(1);
  button('Диктор · FireRedTTS3').fire('click');
  button('✕').fire('click');
  p.toggle();
  await vi.advanceTimersByTimeAsync(1);
  const body = JSON.parse(p.open()[0]!.data!);
  assert.deepEqual([body.voice, body.switch], ['dub:0123456789ab', true]);
  const { scriptManager } = await import('../src/platform/gm');
  const { SettingsStore } = await import('../src/settings/store');
  assert.equal(new SettingsStore((await scriptManager())!).current.voice, 'Speaker_53');
});

test('a second copy of the script on the page mounts nothing and says so in one line', async () => {
  const p = await page();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.resetModules();
  await import('../src/main');
  await vi.advanceTimersByTimeAsync(2000);
  assert.equal(p.doc.body.all('button').filter((b) => b.dataset.vot === 'main').length, 1);
  assert.equal(warn.mock.calls.length, 1);
  warn.mockRestore();
});

test('a live stream is said to be unsupported at once, and nothing is asked or held', async () => {
  const p = await page();
  vi.stubGlobal('vxLive', true);
  p.toggle();
  await vi.advanceTimersByTimeAsync(1);
  assert.equal(p.sent.length, 0);
  assert.match(p.doc.body.textContent, /Прямі трансляції поки не підтримуються/);
  assert.equal(p.doc.found.video!.paused, false);
});

test('a ready voice picked before playback is this video’s alone: asked for at the start, the person’s voice kept', async () => {
  const p = await page();
  const button = (text: string) => p.doc.body.all('button').find((b) => b.textContent === text)!;
  p.doc.body.all('button').find((b) => b.dataset.vot === 'main')!.fire('contextmenu');
  button('Голоси').fire('click');
  p.answer(p.asked('/v1/voices')[0]!, [{ id: 'anna', label: 'Анна', name: 'anna' }]);
  await p.about({ ready: [{ id: 'anna', label: 'Анна', gender: 'female', sample: '/a' }] });
  button('Анна').fire('click');
  button('✕').fire('click');
  p.toggle();
  await vi.advanceTimersByTimeAsync(1);
  const body = JSON.parse(p.open()[0]!.data!);
  assert.deepEqual([body.voice, body.mode, body.switch], ['anna', 'one', true]);
  const { scriptManager } = await import('../src/platform/gm');
  const { SettingsStore } = await import('../src/settings/store');
  assert.equal(new SettingsStore((await scriptManager())!).current.voice, 'Speaker_53');
});
