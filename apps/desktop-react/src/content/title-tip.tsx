import type { ReactNode } from 'react'
import { PathText } from '../ui/PathText'
import type { TitleTip } from './model/title-tip'

export function renderTitleTip(tip: TitleTip | undefined, home: string | null): ReactNode {
  if (tip === undefined) return undefined
  if (typeof tip === 'string') return tip
  return <PathText path={tip.path} home={home} layout="stacked" dir={tip.dir} />
}
