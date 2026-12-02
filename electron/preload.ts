/**
 * The bridge the window gets: `window.ghtDesktop` (src/engine/connect.ts).
 *
 * Sandboxed, so this file can `require('electron')` and nothing else; the
 * channel names are bundled in by scripts/build-node.mjs. Every argument that
 * crosses is checked here, because the page is the less trusted side.
 */

import { contextBridge, ipcRenderer } from 'electron'
import { CHANNELS } from './contract'

const key = (value: unknown): string | null => (typeof value === 'string' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value) ? value : null)

contextBridge.exposeInMainWorld('ghtDesktop', {
  platform: {
    electron: process.versions.electron ?? '',
    chrome: process.versions.chrome ?? '',
    node: process.versions.node ?? '',
    platform: process.platform,
    arch: process.arch,
  },
  engine: {
    snapshot: (): Promise<unknown> => ipcRenderer.invoke(CHANNELS.snapshot),
    onChange(handler: (change: unknown) => void): void {
      if (typeof handler !== 'function') return
      ipcRenderer.on(CHANNELS.change, (_event, change: unknown) => handler(change))
    },
    refresh: (value?: unknown): void => ipcRenderer.send(CHANNELS.refresh, key(value)),
    focus: (value: unknown): void => ipcRenderer.send(CHANNELS.focus, key(value)),
    // Passed as data: the main process reads it as untrusted (src/engine/sync.ts `configure`).
    configure: (patch: unknown): void => ipcRenderer.send(CHANNELS.configure, typeof patch === 'object' && patch !== null ? JSON.parse(JSON.stringify(patch)) : {}),
    // Passed as data, and answered with what happened: the main process checks it (src/engine/actions.ts).
    act: (action: unknown): Promise<unknown> => ipcRenderer.invoke(CHANNELS.act, typeof action === 'object' && action !== null ? JSON.parse(JSON.stringify(action)) : {}),
  },
})
