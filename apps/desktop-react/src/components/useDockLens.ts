import { useCallback, useEffect, useRef } from 'react'
import { DOCK_AXIS } from '../stage/types'
import type { DockAlign, DockEdge } from '../stage/types'
import { dockLens, dockPitch, GROWTH_BIAS } from './dock-lens'


const TILE_DX_VAR: Record<'x' | 'y', string> = {
  x: '--tile-dx-x',
  y: '--tile-dx-y',
}
const TILE_SCALE_VAR = '--tile-scale'
const PLATE_BEFORE_VAR = '--dock-grow-before'
const PLATE_AFTER_VAR = '--dock-grow-after'
const LENS_ATTR = 'data-lens'

export interface DockLensInput {
  edge: DockEdge
  align: DockAlign
  enabled: boolean
}

function tilesOf(strip: HTMLElement): HTMLElement[] {
  return [...strip.querySelectorAll<HTMLElement>(':scope > [data-dock-tile]')]
}

function num(value: string, fallback: number): number {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

export function useDockLens({ edge, align, enabled }: DockLensInput) {
  const strip = useRef<HTMLDivElement | null>(null)
  const pointer = useRef<{ main: number; cross: number; onTile: boolean } | null>(null)
  const frame = useRef<number | null>(null)
  const axis = useRef(DOCK_AXIS[edge])
  axis.current = DOCK_AXIS[edge]
  const bias = useRef(GROWTH_BIAS[align])
  bias.current = GROWTH_BIAS[align]
  const on = useRef(enabled)
  on.current = enabled

  const close = useCallback((el: HTMLElement) => {
    el.removeAttribute(LENS_ATTR)
  }, [])

  const paint = useCallback(() => {
    frame.current = null
    const el = strip.current
    if (!el) return
    const at = pointer.current
    if (!at || !on.current) {
      close(el)
      return
    }

    const vertical = axis.current === 'y'
    const box = el.getBoundingClientRect()
    const hit = el.querySelector<HTMLElement>(':scope > [data-dock="hit"]')
    const band = hit ? hit.getBoundingClientRect() : box
    const inBand = vertical
      ? at.cross >= band.left && at.cross <= band.right
      : at.cross >= band.top && at.cross <= band.bottom
    if (!inBand && !at.onTile) {
      close(el)
      return
    }

    const tiles = tilesOf(el)
    if (tiles.length === 0) {
      close(el)
      return
    }

    const origin = vertical ? box.top + el.clientTop : box.left + el.clientLeft
    const centers = tiles.map((t) =>
      vertical ? t.offsetTop + t.offsetHeight / 2 : t.offsetLeft + t.offsetWidth / 2,
    )
    const size = vertical ? tiles[0].offsetHeight : tiles[0].offsetWidth
    if (!(size > 0)) {
      close(el)
      return
    }

    const css = getComputedStyle(el)
    const max = num(css.getPropertyValue('--dock-lens-max'), 1)
    const reaches = num(css.getPropertyValue('--dock-lens-reach'), 2)
    const lens = dockLens(at.main - origin, {
      centers,
      size,
      max,
      reach: reaches * dockPitch(centers, size),
      bias: bias.current,
    })

    const dxVar = TILE_DX_VAR[vertical ? 'y' : 'x']
    const staleVar = TILE_DX_VAR[vertical ? 'x' : 'y']
    for (let i = 0; i < tiles.length; i += 1) {
      tiles[i].style.removeProperty(staleVar)
      tiles[i].style.setProperty(dxVar, String(lens.dx[i]))
      tiles[i].style.setProperty(TILE_SCALE_VAR, String(lens.scale[i]))
    }
    el.style.setProperty(PLATE_BEFORE_VAR, String(lens.growth * bias.current))
    el.style.setProperty(PLATE_AFTER_VAR, String(lens.growth * (1 - bias.current)))
    el.setAttribute(LENS_ATTR, 'on')
  }, [close])

  const schedule = useCallback(() => {
    if (frame.current !== null) return
    frame.current = requestAnimationFrame(paint)
  }, [paint])

  const onMouseMove = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as Element | null
      const onTile = Boolean(target?.closest?.('[data-dock-tile]'))
      pointer.current =
        axis.current === 'x'
          ? { main: e.clientX, cross: e.clientY, onTile }
          : { main: e.clientY, cross: e.clientX, onTile }
      schedule()
    },
    [schedule],
  )

  const onMouseLeave = useCallback(() => {
    pointer.current = null
    schedule()
  }, [schedule])

  useEffect(() => {
    if (pointer.current) schedule()
  })


  useEffect(() => {
    if (typeof window === 'undefined') return
    const onResize = () => {
      if (pointer.current) schedule()
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [schedule])

  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current)
    },
    [],
  )

  return { stripRef: strip, onMouseMove, onMouseLeave }
}
