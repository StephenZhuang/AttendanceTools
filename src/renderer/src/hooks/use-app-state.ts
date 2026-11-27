import { useCallback, useEffect, useState } from 'react'
import type { Alliance, Season } from '../../../shared/types'
import { api } from '../api'

// 同盟本地记忆 + 赛季默认最新（spec §3）
export function useAppState(): {
  ready: boolean
  alliances: Alliance[]
  allianceId: number | null
  seasons: Season[]
  seasonId: number | null
  selectAlliance: (id: number) => Promise<void>
  selectSeason: (id: number) => void
  createAlliance: (name: string) => Promise<void>
  refreshSeasons: () => Promise<void>
} {
  const [ready, setReady] = useState(false)
  const [alliances, setAlliances] = useState<Alliance[]>([])
  const [allianceId, setAllianceId] = useState<number | null>(null)
  const [seasons, setSeasons] = useState<Season[]>([])
  const [seasonId, setSeasonId] = useState<number | null>(null)

  const selectAlliance = useCallback(async (id: number) => {
    setAllianceId(id)
    await api.setSetting('last_alliance_id', String(id))
    const list = await api.listSeasons(id)
    setSeasons(list)
    setSeasonId(list.length ? list[list.length - 1].id : null)
  }, [])

  const refreshSeasons = useCallback(async () => {
    if (allianceId === null) return
    const list = await api.listSeasons(allianceId)
    setSeasons(list)
    setSeasonId(list.length ? list[list.length - 1].id : null)
  }, [allianceId])

  useEffect(() => {
    ;(async () => {
      const list = await api.listAlliances()
      setAlliances(list)
      const last = await api.getSetting('last_alliance_id')
      const current = list.find(a => a.id === Number(last)) ?? list[0]
      if (current) await selectAlliance(current.id)
      setReady(true)
    })()
  }, [selectAlliance])

  const createAlliance = useCallback(async (name: string) => {
    const a = await api.createAlliance(name)
    setAlliances(await api.listAlliances())
    await selectAlliance(a.id)
  }, [selectAlliance])

  return { ready, alliances, allianceId, seasons, seasonId, selectAlliance, selectSeason: setSeasonId, createAlliance, refreshSeasons }
}