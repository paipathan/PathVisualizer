'use strict';

const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron');
const path = require('path');
const { createApp } = require('./server');

let win = null, backend = null, origin = null;

async function start() {
  backend = createApp({ stateDir: app.getPath('userData') });
  // The same port each time keeps the page's saved preferences; any free one will do.
  const port = await backend.listen(41412).catch(() => backend.listen(0));
  origin = `http://127.0.0.1:${port}`;
  backend.openLast();

  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
  win = new BrowserWindow({
    width: 1500, height: 950, minWidth: 900, minHeight: 600, title: 'Path Visualizer', show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(`${origin}/`)) e.preventDefault(); });
  await win.loadURL(origin);
}

ipcMain.handle('pick-folder', async (e) => {
  if (!e.senderFrame || !e.senderFrame.url.startsWith(`${origin}/`)) return null;
  const r = await dialog.showOpenDialog(win, { title: 'Open a robot project', properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on('window-all-closed', () => { if (backend) backend.close(); app.quit(); });
  app.whenReady().then(start).catch((e) => { dialog.showErrorBox('Path Visualizer could not start', e.message); app.quit(); });
}
