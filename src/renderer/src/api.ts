import type { Api, UpdateStatus } from '../../shared/types'

export type AsyncApi = { [K in keyof Api]: (...args: Parameters<Api[K]>) => Promise<Awaited<ReturnType<Api[K]>>> }

interface UpdateBridge {
  onUpdateStatus(cb: (status: UpdateStatus) => void): () => void
}

declare global {
  interface Window { api: AsyncApi & UpdateBridge }
}

export const api = window.api
