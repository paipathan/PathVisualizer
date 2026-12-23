'use strict';

// Looks for a newer release and, on Windows, installs it. Every release carries latest.yml, which
// electron-builder writes; /releases/latest/download/ always points at the newest one.

const RELEASES = 'https://github.com/paipathan/PathVisualizer/releases/latest';
const EVERY = 4 * 60 * 60 * 1000;

const parse = (v) => { const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v || ''); return m && m.slice(1).map(Number); };
// Only plain x.y.z counts, so nothing odd from the network ends up in a link.
function isNewer(version, current) {
  const a = parse(version), b = parse(current);
  if (!a || !b) return false;
  const i = a.findIndex((n, k) => n !== b[k]);
  return i >= 0 && a[i] > b[i];
}
const versionIn = (yml) => (/^version:\s*['"]?([^\s'"]+)/m.exec(yml) || [])[1];

// fetchText(url) -> text. The Mac app can't replace itself, because macOS only allows that for apps
// signed with a paid Apple account, so there the button downloads the new .dmg.
function createUpdates({ current, platform, fetchText, openExternal, autoUpdater, onChange }) {
  let state = null; // { version, status: available | downloading | installing | opened | failed, percent }
  const set = (next) => { state = next && { ...next, manual: platform !== 'win32' }; onChange(state); };
  const found = (version) => { if (isNewer(version, current) && !(state && state.version === version)) set({ version, status: 'available' }); };

  if (platform === 'win32') {
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.disableDifferentialDownload = true; // needs files of the old release that "latest" doesn't have
    autoUpdater.on('error', () => {}); // reported by the calls below
    autoUpdater.on('download-progress', (p) => { if (state && state.status === 'downloading') set({ ...state, percent: Math.floor(p.percent) }); });
  }

  // Being offline is normal: try again later without a word.
  async function check() {
    if (state && state.status !== 'available') return;
    try {
      if (platform === 'win32') { const r = await autoUpdater.checkForUpdates(); if (r) found(r.updateInfo.version); }
      else found(versionIn(await fetchText(`${RELEASES}/download/latest.yml`)));
    } catch { /* later */ }
  }

  async function install() {
    if (!state || !['available', 'failed', 'opened'].includes(state.status)) return;
    const { version } = state;
    try {
      if (platform !== 'win32') {
        await openExternal(platform === 'darwin' ? `${RELEASES}/download/PathVisualizer-Mac-${version}.dmg` : RELEASES);
        set({ version, status: 'opened' });
        return;
      }
      set({ version, status: 'downloading', percent: 0 });
      await autoUpdater.checkForUpdates(); // after a failure or a long wait, use what is newest now
      await autoUpdater.downloadUpdate();
      set({ version, status: 'installing' });
      autoUpdater.quitAndInstall(true, true);
    } catch { set({ version, status: 'failed' }); }
  }

  return {
    check, install,
    state: () => state,
    start() { check(); setInterval(check, EVERY).unref?.(); },
  };
}

module.exports = { createUpdates, isNewer, versionIn, RELEASES };
