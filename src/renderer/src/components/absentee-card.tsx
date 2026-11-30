import { IconCopy } from '@douyinfe/semi-icons'
import { Button, Toast, Tooltip } from '@douyinfe/semi-ui'
import { useLayoutEffect, useRef, useState } from 'react'
import type { FactionStats } from '../../../shared/types'
import { api } from '../api'
import { pct } from './attendance-blocks'

export default function AbsenteeCard({ faction, copyable = true }: { faction: FactionStats; copyable?: boolean }): JSX.Element {
  const cardRef = useRef<HTMLDivElement>(null)
  const [hasSpare, setHasSpare] = useState(false)

  useLayoutEffect(() => {
    if (!copyable) return
    const card = cardRef.current
    if (!card) return
    const head = card.querySelector<HTMLElement>('.absentee-head')
    const chips = card.querySelector<HTMLElement>('.name-chips')
    if (!head || !chips) return
    // 卡片被等高拉伸留下的空白够放下按钮（22px + 底距 8px + 间隙）时，按钮贴右下角；否则跟随名单流
    const update = (): void => setHasSpare(card.clientHeight - head.offsetHeight - chips.offsetHeight >= 26)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(card)
    ro.observe(chips)
    return () => ro.disconnect()
  }, [copyable, faction])

  const copy = async (): Promise<void> => {
    try {
      await api.copyText(faction.absentees.map(n => `@${n}`).join('、'))
      Toast.success('已复制')
    } catch (e) {
      Toast.error((e as Error).message)
    }
  }
  return (
    <div ref={cardRef} className={hasSpare ? 'absentee-card has-spare' : 'absentee-card'}>
      <div className="absentee-head">
        <span>{faction.faction}</span>
        <span className="absentee-count">缺勤 {faction.absentees.length} 人</span>
        <span className="absentee-rate">出勤率 {pct(faction.rate)}</span>
      </div>
      <div className="name-chips">
        {faction.absentees.map(name => <span key={name}>{name}</span>)}
        {copyable && (
          <Tooltip content="复制缺勤名单">
            <Button className="absentee-copy" theme="borderless" size="small" icon={<IconCopy />} aria-label={`复制${faction.faction}缺勤名单`} onClick={copy} />
          </Tooltip>
        )}
      </div>
    </div>
  )
}
