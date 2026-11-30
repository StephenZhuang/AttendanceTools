import type { UpdateEvent, UpdateStatus } from '../shared/types'

export function initialUpdateStatus(currentVersion: string): UpdateStatus {
  return { state: 'idle', currentVersion }
}

export function applyUpdateEvent(status: UpdateStatus, event: UpdateEvent): UpdateStatus {
  switch (event.type) {
    case 'checking':
      return { state: 'checking', currentVersion: status.currentVersion }
    case 'not-available':
      return { state: 'up-to-date', currentVersion: status.currentVersion }
    case 'available':
      return { state: 'downloading', currentVersion: status.currentVersion, newVersion: event.newVersion, percent: 0 }
    case 'progress': {
      if (status.state !== 'downloading') return status
      const raw = Number.isFinite(event.percent) ? event.percent : 0
      const percent = Math.min(100, Math.max(0, Math.round(raw)))
      if (percent === status.percent) return status
      return { ...status, percent }
    }
    case 'downloaded':
      return status.state === 'ready' ? status : { state: 'ready', currentVersion: status.currentVersion, newVersion: event.newVersion }
    case 'error':
      if (status.state === 'ready' || status.state === 'error') return status
      return { state: 'error', currentVersion: status.currentVersion }
  }
}
