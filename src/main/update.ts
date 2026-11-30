import { app } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { UpdateEvent, UpdateStatus } from '../shared/types'
import { applyUpdateEvent, initialUpdateStatus } from './update-state'

const STALL_TIMEOUT_MS = 5 * 60 * 1000

export class UpdateService {
  private status: UpdateStatus = initialUpdateStatus(app.getVersion())
  private started = false
  private installing = false
  private stallTimer: ReturnType<typeof setTimeout> | null = null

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
    autoUpdater.on('error', err => { console.error('[update]', err); this.emit({ type: 'error' }) })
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
    // 退出失败（安装受阻、只读目录等）时解锁，允许本会话重试
    setTimeout(() => { this.installing = false }, 30_000)
  }

  private emit(event: UpdateEvent): void {
    const next = applyUpdateEvent(this.status, event)
    if (next !== this.status) {
      this.status = next
      this.broadcast(next)
    }
    // 下载停滞看门狗：只有 progress / available 续期，长时间无活动转 error 恢复按钮可用
    if (next.state === 'downloading') {
      if (event.type === 'progress' || event.type === 'available') {
        if (this.stallTimer) clearTimeout(this.stallTimer)
        this.stallTimer = setTimeout(() => {
          this.stallTimer = null
          if (this.status.state === 'downloading') this.emit({ type: 'error' })
        }, STALL_TIMEOUT_MS)
      }
    } else if (this.stallTimer) {
      clearTimeout(this.stallTimer)
      this.stallTimer = null
    }
  }
}
