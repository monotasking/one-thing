import type { ReactNode } from 'react'
import s from './VegaExample.module.css'

export function ExampleWrapper({ children, single }: { children: ReactNode; single?: boolean }) {
  return (
    <div className={s.page}>
      <div className={single ? `${s.grid} ${s.single}` : s.grid}>{children}</div>
    </div>
  )
}

export function Example({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className={s.example} data-example={title}>
      <div className={s.exampleTitle}>{title}</div>
      <div className={s.exampleContent}>{children}</div>
    </div>
  )
}
