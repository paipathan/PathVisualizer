'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pathvizDesktop', { pickFolder: () => ipcRenderer.invoke('pick-folder') });
