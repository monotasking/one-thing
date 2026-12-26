import { useEffect, useState } from 'react'
import { Globe } from '../../components/icons'
import { browserTabOf, browserTabsQuery } from '../../data/browser-source'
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
  const [broken, setBroken] = useState(false)
  useEffect(() => setBroken(false), [icon])
  if (icon && !broken) {
    return <img className={s.icon} src={icon} alt="" decoding="async" onError={() => setBroken(true)} />
  }
  const host = hostOf(row?.url ?? '')
  return host ? <Favicon domain={host} /> : <Globe className={s.globe} strokeWidth={1.75} aria-hidden="true" />
}
