import { contextBridge, ipcRenderer } from 'electron';
import { createPreloadBridge } from './bridge-factory.ts';

export { createPreloadBridge };

contextBridge.exposeInMainWorld('zmailDesktop', createPreloadBridge(ipcRenderer));
