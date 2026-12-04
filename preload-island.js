'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('IslandBridge', {
  setIgnoreMouse: (ignore) => ipcRenderer.send('island:mouse', Boolean(ignore)),
  setSize: (w, h) => ipcRenderer.send('island:size', Number(w) || 122, Number(h) || 34),
  onSync: (cb) => {
    ipcRenderer.on('island:sync', (_e, data) => { try { cb(data); } catch {} });
  },
});
