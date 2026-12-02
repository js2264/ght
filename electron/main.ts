/**
 * The desktop app's main process (SPECS §9.1): the engine, and one window.
 *
 * The engine runs here, in Node, with the `gh` login — never in the page. The
 * page asks for the snapshot and is sent every change over a narrow bridge
 * (electron/preload.ts): four calls, plain data, nothing that lets the page
 * reach Node or the token.
 *
 * Built as chromosomix's window is: the page is served from its own scheme
 * (`app://ght/`), with a Content-Security-Policy on every response; the
 * renderer is sandboxed and isolated; a link opens in the system browser,
 * never in the app; navigation away from the app is refused.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { BrowserWindow, Menu, app, dialog, ipcMain, protocol, shell, type MenuItemConstructorOptions } from 'electron'
import type { Action, Change, ConfigPatch } from '../src/model'
import { Supervisor } from '../node/start'
import { CHANNELS } from './contract'
import { APP_INDEX, APP_ORIGIN, APP_SCHEME, CSP, contentType, resolveInside } from './protocol'

const RENDERER_ROOT = join(__dirname, '..', 'renderer')

protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } }])
app.enableSandbox()

const engine = new Supervisor(process.argv, (message) => console.log(`ght: ${message}`))

async function handleAppRequest(request: Request): Promise<Response> {
  const url = new URL(request.url)
  if (`${url.protocol}//${url.host}` !== APP_ORIGIN) return new Response('Not found', { status: 404 })
  const pathname = url.pathname === '/' ? '/index.html' : url.pathname
  const file = resolveInside(RENDERER_ROOT, pathname)
  if (file === null) return new Response('Forbidden', { status: 403 })
  try {
    const body = await readFile(file)
    return new Response(body, { status: 200, headers: { 'content-type': contentType(file), 'content-security-policy': CSP, 'x-content-type-options': 'nosniff' } })
  } catch {
    return new Response('Not found', { status: 404 })
  }
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 900,
    minHeight: 560,
    show: false,
    title: 'ght',
    backgroundColor: '#191a1c',
    titleBarStyle: process.platform === 'darwin' ? 'default' : undefined,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  })
  window.once('ready-to-show', () => window.show())
  const send = (change: Change): void => {
    if (!window.isDestroyed()) window.webContents.send(CHANNELS.change, change)
  }
  const unsubscribe = engine.subscribe(send)
  window.on('closed', unsubscribe)
  void window.loadURL(APP_INDEX)
}

function buildMenu(): Menu {
  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
    { role: 'editMenu' },
    {
      label: 'View',
      // ⌘R is the page's own refresh (ask GitHub now) and ⌘T its theme: reloading the window moves to ⇧⌘R.
      submenu: [{ role: 'reload', accelerator: 'Shift+CmdOrCtrl+R' }, { role: 'togglefullscreen' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }],
    },
    { role: 'windowMenu' },
    { role: 'help', submenu: [{ label: 'ght on GitHub', click: () => void shell.openExternal('https://github.com/js2264/ght') }] },
  ]
  return Menu.buildFromTemplate(template)
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const [existing] = BrowserWindow.getAllWindows()
    if (existing === undefined) return
    if (existing.isMinimized()) existing.restore()
    existing.focus()
  })

  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://')) void shell.openExternal(url)
      return { action: 'deny' }
    })
    contents.on('will-navigate', (event, url) => {
      if (url.startsWith(`${APP_ORIGIN}/`)) return
      event.preventDefault()
      if (url.startsWith('https://')) void shell.openExternal(url)
    })
    contents.on('will-attach-webview', (event) => event.preventDefault())
  })

  ipcMain.handle(CHANNELS.snapshot, () => engine.snapshot())
  ipcMain.on(CHANNELS.refresh, (_event, key: unknown) => engine.refresh(typeof key === 'string' ? key : undefined))
  ipcMain.on(CHANNELS.focus, (_event, key: unknown) => engine.focus(typeof key === 'string' ? key : null))
  ipcMain.on(CHANNELS.configure, (_event, patch: unknown) => engine.configure(typeof patch === 'object' && patch !== null ? (patch as ConfigPatch) : {}))
  ipcMain.handle(CHANNELS.act, (_event, action: unknown) => engine.act(action as Action))
  // The system's folder dialog over the window that asked: a path, or null.
  ipcMain.handle(CHANNELS.chooseFolder, async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    const options = { title: 'A folder for working clones', buttonLabel: 'Choose', properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'> }
    const answer = window === null ? await dialog.showOpenDialog(options) : await dialog.showOpenDialog(window, options)
    return answer.canceled ? null : (answer.filePaths[0] ?? null)
  })

  void app.whenReady().then(async () => {
    protocol.handle(APP_SCHEME, handleAppRequest)
    Menu.setApplicationMenu(buildMenu())
    await engine.start()
    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  app.on('before-quit', () => engine.stop())
}
