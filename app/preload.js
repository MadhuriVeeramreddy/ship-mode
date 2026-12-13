'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ship', {
  // entry window
  onEntry: (fn) => ipcRenderer.on('entry:show', (_e, payload) => fn(payload)),
  onTimeout: (fn) => ipcRenderer.on('entry:timeout', () => fn()),
  respond: (action, answer) => ipcRenderer.send('entry:respond', { action, answer }),
  closed: () => ipcRenderer.send('entry:closed'),
  askFocus: () => ipcRenderer.send('entry:focus'),
  ready: () => ipcRenderer.send('entry:ready'),

  // board + pill
  onTick: (fn) => ipcRenderer.on('tick', (_e, s) => fn(s)),
  onBoard: (fn) => ipcRenderer.on('board:data', (_e, d) => fn(d)),
  requestBoard: () => ipcRenderer.invoke('board:request'),
  copyLog: () => ipcRenderer.send('board:copy'),
  startSession: () => ipcRenderer.send('session:start'),
  pauseSession: () => ipcRenderer.send('session:pause'),
  resumeSession: () => ipcRenderer.send('session:resume'),
  stopSession: () => ipcRenderer.send('session:stop'),
  exitFull: () => ipcRenderer.send('full:exit'),
  minimizeFull: () => ipcRenderer.send('full:minimize'),
  setFullWindowed: (on) => ipcRenderer.send('full:windowed', on),
  onFullMode: (fn) => ipcRenderer.on('full:mode', (_e, m) => fn(m)),
});
