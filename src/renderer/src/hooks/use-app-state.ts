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
  refreshSeasons: (opts?: { selectLatest?: boolean }) => Promise<void>
  refreshAlliances: () => Promise<void>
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

  const refreshSeasons = useCallback(async (opts?: { selectLatest?: boolean }) => {
    if (allianceId === null) return
    try {
      const list = await api.listSeasons(allianceId)
      setSeasons(list)
      if (opts?.selectLatest === false) {
        // spec §3 管理页：保留当前选中；被删时回退剩余最新
        setSeasonId(cur => (cur !== null && list.some(s => s.id === cur)) ? cur : (list.length ? list[list.length - 1].id : null))
      } else {
        setSeasonId(list.length ? list[list.length - 1].id : null)
      }
    } catch (e) {
      Toast.error((e as Error).message)
    }
  }, [allianceId])

  // spec §3 管理页：改名后刷新列表保持选中；删除当前同盟后切到剩余第一个，无剩余回到创建引导
  const refreshAlliances = useCallback(async () => {
    try {
      const list = await api.listAlliances()
      setAlliances(list)
      if (allianceId !== null && list.some(a => a.id === allianceId)) return
      if (list.length) {
        await selectAlliance(list[0].id)
      } else {
        setAllianceId(null)
        setSeasons([])
        setSeasonId(null)
      }
    } catch (e) {
      Toast.error((e as Error).message)
    }
  }, [allianceId, selectAlliance])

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

  return { ready, alliances, allianceId, seasons, seasonId, selectAlliance, selectSeason: setSeasonId, createAlliance, refreshSeasons, refreshAlliances }
}