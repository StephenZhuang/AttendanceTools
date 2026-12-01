import { app, BrowserWindow, dialog } from 'electron'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { openDb } from './db'
import { registerIpc } from './ipc'
import { Repo } from './repo'
import { UpdateService } from './update'
import { UPDATE_STATUS_CHANNEL } from '../shared/types'

const req = createRequire(__filename)

let mainWindow: BrowserWindow | null = null

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    title: '三战考勤工具',
    // 开发态窗口/任务栏图标；打包后的图标由 electron-builder 写入 exe/icns
    icon: process.env.ELECTRON_RENDERER_URL ? path.join(__dirname, '../../build/icon.png') : undefined,
    webPreferences: { preload: path.join(__dirname, '../preload/index.js'), contextIsolation: true, sandbox: false }
  })
  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
  mainWindow.on('closed', () => { mainWindow = null })
}

async function bootstrap(): Promise<void> {
  const wasm = new Uint8Array(fs.readFileSync(req.resolve('sql.js/dist/sql-wasm.wasm')))
  const dbPath = path.join(app.getPath('userData'), 'attendance.db')
  const existing = fs.existsSync(dbPath) ? new Uint8Array(fs.readFileSync(dbPath)) : undefined
  const db = await openDb(wasm, existing)
  const repo = new Repo(db, () => fs.writeFileSync(dbPath, Buffer.from(db.export())))
  const update = new UpdateService(status => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send(UPDATE_STATUS_CHANNEL, status)
    }
  })
  registerIpc(repo, { dbBytes: () => db.export(), win: () => mainWindow, update })
  createWindow()
  update.start()
}

app.whenReady().then(() => {
  bootstrap().catch((e: unknown) => {
    dialog.showErrorBox('启动失败', e instanceof Error ? e.message : String(e))
    app.quit()
  })
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})