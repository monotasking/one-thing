import type { ComponentType, ReactNode } from 'react'
import s from './session-asides.module.css'


export type SessionAsidePlace = 'top' | 'side'

export interface SessionAside {
  readonly id: string
  readonly place: SessionAsidePlace
  readonly available: () => boolean
  readonly useShown: (sessionId: string) => boolean
  readonly Component: ComponentType<{ readonly sessionId: string }>
}

const registry: SessionAside[] = []

export function registerSessionAside(aside: SessionAside): () => void {
  const at = registry.findIndex((one) => one.id === aside.id)
  if (at >= 0) registry.splice(at, 1, aside)
  else registry.push(aside)
  return () => {
    const index = registry.indexOf(aside)
    if (index >= 0) registry.splice(index, 1)
  }
}

function AsideSlot({ aside, sessionId }: { aside: SessionAside; sessionId: string }) {
  const shown = aside.useShown(sessionId)
  return shown ? <aside.Component sessionId={sessionId} /> : null
}

export function SessionAsideFrame({ sessionId, children }: { sessionId: string; children: ReactNode }) {
  const present = registry.filter((aside) => aside.available())
  if (present.length === 0) return <>{children}</>
  return (
    <div className={s.frame} data-session-aside-frame="">
      {present
        .filter((aside) => aside.place === 'top')
        .map((aside) => (
          <AsideSlot key={aside.id} aside={aside} sessionId={sessionId} />
        ))}
      <div className={s.row}>
        <div className={s.main}>{children}</div>
        {present
          .filter((aside) => aside.place === 'side')
          .map((aside) => (
            <AsideSlot key={aside.id} aside={aside} sessionId={sessionId} />
          ))}
      </div>
    </div>
  )
}
