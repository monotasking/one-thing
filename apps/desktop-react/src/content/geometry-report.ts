import { createContext, useContext } from 'react'


export interface UserToggle {
  readonly el: HTMLElement | null
  readonly open: boolean
  readonly durationMs: number
  readonly height?: number
}

export interface GeometryJump {
  readonly el?: HTMLElement | null
  readonly top?: number
  readonly block?: 'start' | 'center' | 'nearest'
  readonly behavior?: ScrollBehavior
}

export interface GeometryReport {
  toggle(change: UserToggle): boolean
  jump(change: GeometryJump): void
}

export const NOOP_GEOMETRY_REPORT: GeometryReport = {
  toggle: (change) => change.open,
  jump: (change) => {
    if (!change.el) return
    change.el.scrollIntoView({ block: change.block ?? 'nearest', behavior: change.behavior })
  },
}

export const GeometryReportContext = createContext<GeometryReport>(NOOP_GEOMETRY_REPORT)

export function useGeometryReport(): GeometryReport {
  return useContext(GeometryReportContext)
}
