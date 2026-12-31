import { contextBridge, ipcRenderer } from 'electron';
import type { Board } from '../shared/types';

const board: Board = {
  call: (name, args) => ipcRenderer.invoke('call', name, args),
  onEvent: (fn) => { ipcRenderer.on('event', (_e, name, data) => fn(name, data)); },
};
contextBridge.exposeInMainWorld('board', board);
