import { app } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { UpdateEvent, UpdateStatus } from '../shared/types'
import { applyUpdateEvent, initialUpdateStatus } from './update-state'

export class UpdateService {
  private status: UpdateStatus = initialUpdateStatus(app.getVersion())
  private started = false
  private installing = false

  constructor(private readonly broadcast: (status: UpdateStatus) => void) {}

  start(): void {
    if (this.started || !app.isPackaged) return
    this.started = true
    autoUpdater.autoDownload = true
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.on('checking-for-update', () => this.emit({ type: 'checking' }))
    autoUpdater.on('update-not-available', () => this.emit({ type: 'not-available' }))
    autoUpdater.on('update-available', info => this.emit({ type: 'available', newVersion: info.version }))
    autoUpdater.on('download-progress', progress => this.emit({ type: 'progress', percent: progress.percent }))
    autoUpdater.on('update-downloaded', info => this.emit({ type: 'downloaded', newVersion: info.version }))
    autoUpdater.on('error', () => this.emit({ type: 'error' }))
    setTimeout(() => this.check(), 5000)
  }

  getStatus(): UpdateStatus {
    return this.status
  }

  check(): void {
    if (!app.isPackaged) return
    if (this.status.state === 'downloading' || this.status.state === 'ready') return
    autoUpdater.checkForUpdates().catch(() => this.emit({ type: 'error' }))
  }

  install(): void {
    if (this.installing || this.status.state !== 'ready') return
    this.installing = true
    autoUpdater.quitAndInstall()
  }

  private emit(event: UpdateEvent): void {
    const next = applyUpdateEvent(this.status, event)
    if (next === this.status) return
    this.status = next
    this.broadcast(next)
  }
}
