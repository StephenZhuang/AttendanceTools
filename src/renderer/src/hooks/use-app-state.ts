import { useCallback, useEffect, useRef, useState } from 'react'
import { Toast } from '@douyinfe/semi-ui'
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
  const seq = useRef(0)

  const selectAlliance = useCallback(async (id: number) => {
    const my = ++seq.current
    setAllianceId(id)
    try {
      await api.setSetting('last_alliance_id', String(id))
      const list = await api.listSeasons(id)
      if (my !== seq.current) return
      setSeasons(list)
      setSeasonId(list.length ? list[list.length - 1].id : null)
    } catch (e) {
      Toast.error((e as Error).message)
    }
  }, [])

  const refreshSeasons = useCallback(async () => {
    if (allianceId === null) return
    try {
      const list = await api.listSeasons(allianceId)
      setSeasons(list)
      setSeasonId(list.length ? list[list.length - 1].id : null)
    } catch (e) {
      Toast.error((e as Error).message)
    }
  }, [allianceId])

  useEffect(() => {
    ;(async () => {
      try {
        const list = await api.listAlliances()
        setAlliances(list)
        const last = await api.getSetting('last_alliance_id')
        const current = list.find(a => a.id === Number(last)) ?? list[0]
        if (current) await selectAlliance(current.id)
      } catch (e) {
        Toast.error((e as Error).message)
      } finally {
        setReady(true)
      }
    })()
  }, [selectAlliance])

  const createAlliance = useCallback(async (name: string) => {
    try {
      const a = await api.createAlliance(name)
      setAlliances(await api.listAlliances())
      await selectAlliance(a.id)
    } catch (e) {
      Toast.error((e as Error).message)
    }
  }, [selectAlliance])

  return { ready, alliances, allianceId, seasons, seasonId, selectAlliance, selectSeason: setSeasonId, createAlliance, refreshSeasons }
}