import assert from 'node:assert/strict';
import { test } from 'vitest';

import { DEFAULTS, SERVER, loadSettings } from '../src/settings/store';

test('defaults: no voice (the server\'s default one), original at 10%, full voice volume, wait for voice', () => {
  assert.equal(DEFAULTS.voice, ''); // audit 8: none built in, the server voices in its default one
  assert.equal(DEFAULTS.origVolume, 0.1);
  assert.equal(DEFAULTS.voiceVolume, 1);
  assert.equal(DEFAULTS.waitForVoice, true);
  assert.equal(DEFAULTS.mode, ''); // the speakers' voices as the server has them for the video
});

test('loadSettings: saved settings over the defaults', () => {
  assert.deepEqual([loadSettings({ voice: 'Speaker_30', token: 't' }).voice, loadSettings({ token: 't' }).token], ['Speaker_30', 't']);
  assert.equal(loadSettings({}).voice, '');
  assert.equal(loadSettings({ voice: 'Speaker_53' }).voice, 'Speaker_53'); // who has the old built-in one stored keeps it
});

test('defaults: original stays ducked for the whole session', () => {
  assert.equal(DEFAULTS.duckAlways, true);
});

test('the server is the one the script was served from: no setting can change it', () => {
  assert.equal(SERVER, '__VOXARBOR_SERVER__'); // the server puts its public address here when serving the script
  assert.equal('server' in DEFAULTS, false);
});
