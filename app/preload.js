'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pathvizDesktop', {
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  updateState: () => ipcRenderer.invoke('update-state'),
  installUpdate: () => ipcRenderer.invoke('update-install'),
  onUpdate: (fn) => { ipcRenderer.on('update', (_, state) => fn(state)); },
});
