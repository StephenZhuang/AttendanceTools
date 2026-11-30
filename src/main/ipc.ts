import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeImage, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { decodeCsv, formatDisplay, orderByFileTime, parseFileTime, parseMembers } from '../core/csv'
import { aggregateAttendance } from '../core/stats'
import type { Api } from '../shared/types'
import { buildAttendanceWorkbook, buildRangeWorkbook } from './export-excel'
import type { Repo } from './repo'
import type { UpdateService } from './update'

export function registerIpc(repo: Repo, deps: { dbBytes: () => Uint8Array; win: () => BrowserWindow | null; update: UpdateService }): void {
  // 归档赛季只读守卫（spec §3）
  const guard = (seasonId: number): void => {
    if (!repo.isLatestSeason(seasonId)) throw new Error('归档赛季只读，不可修改')
  }
  const saveDialog = async (defaultName: string, ext: string): Promise<string | null> => {
    const opts = { defaultPath: defaultName, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] }
    const w = deps.win()
    const res = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts)
    return res.canceled || !res.filePath ? null : res.filePath
  }
  const handlers: Api = {
    listAlliances: () => repo.listAlliances(),
    createAlliance: name => repo.createAlliance(name),
    renameAlliance: (id, name) => repo.renameAlliance(id, name),
    deleteAlliance: id => repo.deleteAlliance(id),
    getSetting: key => repo.getSetting(key),
    setSetting: (key, value) => repo.setSetting(key, value),
    listSeasons: allianceId => repo.listSeasons(allianceId),
    createSeason: (allianceId, name, startTime) => repo.createSeason(allianceId, name, startTime),
    renameSeason: (seasonId, name) => repo.renameSeason(seasonId, name),
    deleteSeason: seasonId => repo.deleteSeason(seasonId),
    listNodes: seasonId => repo.listNodes(seasonId),
    saveNode: (seasonId, id, name, time) => { guard(seasonId); return repo.saveNode(seasonId, id, name, time) },
    deleteNode: (seasonId, id) => { guard(seasonId); repo.deleteNode(seasonId, id) },
    previewAttendance: (a, b) => {
      const [before, after] = orderByFileTime(a, b)
      const beforeRaw = decodeCsv(before.buf)
      const afterRaw = decodeCsv(after.buf)
      const beforeRows = parseMembers(beforeRaw)
      const afterRows = parseMembers(afterRaw)
      const bn = new Set(beforeRows.map(r => r.name))
      const an = new Set(afterRows.map(r => r.name))
      return {
        beforeName: before.name, afterName: after.name,
        beforeTime: parseFileTime(before.name), afterTime: parseFileTime(after.name),
        common: beforeRows.filter(r => an.has(r.name)).length,
        newcomers: afterRows.filter(r => !bn.has(r.name)).map(r => r.name),
        leavers: beforeRows.filter(r => !an.has(r.name)).map(r => r.name),
        beforeRows, afterRows, beforeRaw, afterRaw
      }
    },
    createAttendance: (seasonId, startTime, endTime, ignored, before, after) => {
      guard(seasonId)
      return repo.createAttendance(seasonId, startTime, endTime, ignored, before, after)
    },
    listAttendances: seasonId => repo.listAttendances(seasonId),
    getAttendanceDetail: (id, raw) => repo.getAttendanceDetail(id, raw === true),
    updateIgnored: (seasonId, id, ignored) => { guard(seasonId); repo.updateIgnored(seasonId, id, ignored) },
    deleteAttendance: (seasonId, id) => { guard(seasonId); repo.deleteAttendance(seasonId, id) },
    mergeAttendances: (seasonId, ids) => { guard(seasonId); repo.mergeAttendances(seasonId, ids) },
    unmergeAttendance: (seasonId, id) => { guard(seasonId); repo.unmergeAttendance(seasonId, id) },
    getLastIgnored: allianceId => repo.getLastIgnored(allianceId),
    listMembers: allianceId => repo.listMembers(allianceId),
    getMemberSnapshots: memberId => repo.getMemberSnapshots(memberId),
    mergeMembers: (oldId, targetId) => repo.mergeMembers(oldId, targetId),
    getSeasonMemberHistories: seasonId => repo.getSeasonMemberHistories(seasonId),
    getRangeStats: (seasonId, range) => repo.getRangeStats(seasonId, range),
    copyPng: dataUrl => {
      clipboard.writeImage(nativeImage.createFromDataURL(dataUrl))
    },
    copyText: text => {
      clipboard.writeText(text)
    },
    exportAttendanceExcel: async (id, ignored) => {
      const detail = repo.getAttendanceDetail(id)
      const stats = aggregateAttendance(detail.results, ignored)
      const file = await saveDialog(`考勤_${formatDisplay(detail.meta.startTime).slice(0, 10)}.xlsx`, 'xlsx')
      if (!file) return null
      await buildAttendanceWorkbook({ ...detail.meta, ignored }, stats, detail.results).xlsx.writeFile(file)
      return file
    },
    exportRangeExcel: async (seasonId, range, label) => {
      const stats = repo.getRangeStats(seasonId, range)
      const file = await saveDialog(`统计_${formatDisplay(range.start).slice(0, 10)}_${formatDisplay(range.end).slice(0, 10)}.xlsx`, 'xlsx')
      if (!file) return null
      await buildRangeWorkbook(label, stats).xlsx.writeFile(file)
      return file
    },
    backupDatabase: async () => {
      const file = await saveDialog(`attendance-backup-${new Date().toISOString().slice(0, 10)}.db`, 'db')
      if (!file) return null
      fs.writeFileSync(file, Buffer.from(deps.dbBytes()))
      return file
    },
    openUserManual: async () => {
      const file = app.isPackaged
        ? path.join(process.resourcesPath, '用户使用手册.html')
        : path.join(app.getAppPath(), 'docs', '用户使用手册.html')
      const err = await shell.openPath(file)
      if (err) throw new Error(err)
    },
    getUpdateStatus: () => deps.update.getStatus(),
    checkForUpdates: () => deps.update.check(),
    installUpdate: () => deps.update.install()
  }
  for (const [name, fn] of Object.entries(handlers)) {
    ipcMain.handle(`api:${name}`, (_event, ...args: unknown[]) => (fn as (...a: unknown[]) => unknown)(...args))
  }
}