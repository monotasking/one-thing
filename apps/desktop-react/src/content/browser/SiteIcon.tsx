import { useEffect, useState } from 'react'
import { Globe } from '../../components/icons'
import { browserTabOf, browserTabsQuery, useAgentFreshTabs } from '../../data/browser-source'
import { useQuery } from '../../data/kernel'
import { Favicon } from '../research/Favicon'
import s from './SiteIcon.module.css'

function hostOf(url: string): string {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' ? parsed.hostname : ''
  } catch {
    return ''
  }
}

export function SiteIcon({ id }: { id: string }) {
  const tabs = useQuery(browserTabsQuery)
  const row = tabs.data?.tabs.find((tab) => tab.id === id) ?? browserTabOf(id)
  const icon = row?.favicon
  const fresh = useAgentFreshTabs((st) => st.ids.has(id))
  const [broken, setBroken] = useState(false)
  useEffect(() => setBroken(false), [icon])
  const host = hostOf(row?.url ?? '')
  const glyph = icon && !broken
    ? <img className={s.icon} src={icon} alt="" decoding="async" onError={() => setBroken(true)} />
    : host ? <Favicon domain={host} /> : <Globe className={s.globe} strokeWidth={1.75} aria-hidden="true" />
  /*
   * 休眠的格(12-31 标签整理第一期):图标画淡,让「切回来会重新加载」有个看得见的样子。
   * 判据是主进程那一格事实 `sleeping`,壳不自己猜。
   */
  const shown = row?.sleeping ? <span className={s.sleeping} data-sleeping="">{glyph}</span> : glyph
  /*
   * agent 开的、还没点开过的那一格(第二期 ①):挂一格通用的 `data-tab-attention`,标签条用
   * `:has()` 给整格画虚线。标签条不认识网页这一种,它只认这一格标记。
   */
  return fresh ? <span className={s.attention} data-tab-attention="">{shown}</span> : shown
}
