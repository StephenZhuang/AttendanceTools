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
    case 'progress':
      if (status.state !== 'downloading') return status
      return { ...status, percent: Math.min(100, Math.max(0, Math.round(event.percent))) }
    case 'downloaded':
      return { state: 'ready', currentVersion: status.currentVersion, newVersion: event.newVersion }
    case 'error':
      return { state: 'error', currentVersion: status.currentVersion }
  }
}
