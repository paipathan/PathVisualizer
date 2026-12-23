'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');
const { createUpdates, isNewer, versionIn } = require('../lib/updates');

test('compares versions as numbers and ignores anything unusual', () => {
  assert.ok(isNewer('0.1.10', '0.1.9'));
  assert.ok(isNewer('1.0.0', '0.9.9'));
  for (const v of ['0.1.9', '0.1.8', '0.0.99', '', undefined, '9.9.9-beta', '9.9.9/../x']) assert.ok(!isNewer(v, '0.1.9'), String(v));
  assert.equal(versionIn("version: 0.1.4\nfiles:\n  - url: a.exe\n"), '0.1.4');
  assert.equal(versionIn('<html>'), undefined);
});

test('on a Mac, offers the update and downloads the right file', async () => {
  const seen = [], opened = [];
  const u = createUpdates({ current: '0.1.3', platform: 'darwin', fetchText: async () => 'version: 0.1.4\n', openExternal: async (x) => opened.push(x), onChange: (s) => seen.push(s.status) });
  await u.install();
  assert.deepEqual(opened, []);
  await u.check();
  await u.check();
  await u.install();
  assert.deepEqual(seen, ['available', 'opened']);
  assert.deepEqual(opened, ['https://github.com/paipathan/PathVisualizer/releases/latest/download/PathVisualizer-Mac-0.1.4.dmg']);
});

test('says nothing when offline or already up to date', async () => {
  for (const fetchText of [async () => { throw new Error('offline'); }, async () => 'version: 0.1.3\n']) {
    const u = createUpdates({ current: '0.1.3', platform: 'darwin', fetchText, onChange: () => assert.fail('no notice expected') });
    await u.check();
    assert.equal(u.state(), null);
  }
});

test('on Windows, a failed download can be tried again', async () => {
  let ok = false, installed = 0;
  const autoUpdater = Object.assign(new EventEmitter(), {
    checkForUpdates: async () => ({ updateInfo: { version: '0.1.4' } }),
    downloadUpdate: async () => { if (!ok) throw new Error('lost connection'); autoUpdater.emit('download-progress', { percent: 41.7 }); },
    quitAndInstall: () => { installed++; },
  });
  const seen = [];
  const u = createUpdates({ current: '0.1.3', platform: 'win32', autoUpdater, onChange: (s) => seen.push(s.percent === undefined ? s.status : `${s.status} ${s.percent}`) });
  await u.check();
  await u.install();
  assert.equal(installed, 0);
  ok = true;
  await u.install();
  assert.deepEqual(seen, ['available', 'downloading 0', 'failed', 'downloading 0', 'downloading 41', 'installing']);
  assert.equal(installed, 1);
});
