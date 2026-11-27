import type { Api } from '../../shared/types'

export type AsyncApi = { [K in keyof Api]: (...args: Parameters<Api[K]>) => Promise<Awaited<ReturnType<Api[K]>>> }

declare global {
  interface Window { api: AsyncApi }
}

export const api = window.api