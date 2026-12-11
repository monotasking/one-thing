import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import {
  GeometryReportContext,
  NOOP_GEOMETRY_REPORT,
  useGeometryReport,
  type GeometryJump,
  type GeometryReport,
  type UserToggle,
} from '../geometry-report'


const shellSrc = (rel: string) =>
  readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), rel), 'utf-8')
    .replace(/\/\*[\s\S]*?\*\//g, '')

function Reporter({ change }: { change: UserToggle }) {
  const report = useGeometryReport()
  Reporter.answer = report.toggle(change)
  return null
}
Reporter.answer = undefined as boolean | undefined

const CHANGE: UserToggle = { el: null, open: false, durationMs: 180 }

describe('geometry-report:开与合走同一个口', () => {
  it('缺省是**恒等**,不是 noop —— 流之外的消费者照样写得了状态', () => {
    render(<Reporter change={{ ...CHANGE, open: true }} />)
    expect(Reporter.answer).toBe(true)
    render(<Reporter change={{ ...CHANGE, open: false }} />)
    expect(Reporter.answer).toBe(false)
  })

  it('装了通道就报到那一头,带的是「哪一块 / 开还是合 / 过渡多长」', () => {
    const heard: UserToggle[] = []
    render(
      <GeometryReportContext.Provider
        value={{ toggle: (change) => { heard.push(change); return change.open }, jump: () => {} }}
      >
        <Reporter change={CHANGE} />
      </GeometryReportContext.Provider>,
    )
    expect(heard).toEqual([CHANGE])
  })

  it('三族可折叠的东西都把写状态那一句挂在返回值上', () => {
    const thought = shellSrc('../ThinkingSegment.tsx')
    const card = shellSrc('../tools/ToolCard.tsx')
    const compact = shellSrc('../CompactSeam.tsx')
    expect(thought).toMatch(/setExpanded\(report\.toggle\(\{/)
    expect(card).toMatch(/setOpen\(report\.toggle\(\{/)
    expect(card).toMatch(/const next = report\.toggle\(\{/)
    expect(compact).toMatch(/setOpen\(report\.toggle\(\{/)
    for (const src of [thought, card, compact]) {
      expect(src).not.toMatch(/useNoteUserExpand/)
      expect(src).not.toMatch(/useNoteFold/)
    }
  })

  it('`viewport/` 与 `ChatStream` 里不出现任何一族可折叠东西的名字', () => {
    const names = ['ThinkingSegment', 'ToolCard', 'CompactSeam', 'Seam']
    for (const rel of [
      '../viewport/anchor.ts',
      '../viewport/tail-pad.ts',
      '../viewport/intent-window.ts',
      '../viewport/use-viewport-anchor.ts',
    ]) {
      const src = shellSrc(rel)
      for (const name of names) expect(src).not.toMatch(new RegExp(`\\b${name}\\b`))
    }
    const stream = shellSrc('../ChatStream.tsx')
    expect(stream).toMatch(/<GeometryReportContext\.Provider value=\{geometryReport\}>/)
    expect(stream.match(/GeometryReportContext/g)?.length).toBe(3)
  })

  it('`ui/Fold` 的底把手在有人钉着视口时不再自己滚,但焦点照旧接走', () => {
    const fold = shellSrc('../../ui/Fold.tsx')
    expect(fold).toMatch(/head\.focus\(\{ preventScroll: true \}\)[\s\S]{0,200}?if \(anchored\) return/)
    expect(fold).toMatch(/head\.scrollIntoView\(\{ block: 'nearest' \}\)/)
    expect(shellSrc('../CompactSeam.tsx')).toMatch(/<Fold\s+anchored/)
  })
})

describe('geometry-report:人说了要去哪', () => {
  it('缺省退回浏览器自己那一发 `scrollIntoView`(流之外行为恒等)', () => {
    const calls: unknown[] = []
    const el = { scrollIntoView: (o: unknown) => calls.push(o) } as unknown as HTMLElement
    NOOP_GEOMETRY_REPORT.jump({ el, block: 'center', behavior: 'smooth' })
    expect(calls).toEqual([{ block: 'center', behavior: 'smooth' }])
    expect(() => NOOP_GEOMETRY_REPORT.jump({ el: null })).not.toThrow()
  })

  it('装了通道就报到那一头', () => {
    const heard: GeometryJump[] = []
    const report: GeometryReport = { toggle: (c) => c.open, jump: (c) => heard.push(c) }
    function Jumper() {
      const r = useGeometryReport()
      r.jump({ top: 42, behavior: 'smooth' })
      return null
    }
    render(
      <GeometryReportContext.Provider value={report}>
        <Jumper />
      </GeometryReportContext.Provider>,
    )
    expect(heard).toEqual([{ top: 42, behavior: 'smooth' }])
  })

  it('三处从前各写各的滚动位都改走这一个口了', () => {
    const locate = shellSrc('../use-message-locate.ts')
    expect(locate).toMatch(/geometryPortOf\(sessionId\)\.jump\(\{ top, behavior: 'smooth' \}\)/)
    expect(locate).not.toMatch(/el\.scrollTo\(/)
    const research = shellSrc('../research/ResearchSegment.tsx')
    const foot = shellSrc('../research/SourceFoot.tsx')
    for (const src of [research, foot]) {
      expect(src).not.toMatch(/scrollIntoView\(/)
      expect(src).not.toMatch(/\.jump\(/)
    }
    for (const rel of ['../CompactSeam.tsx']) {
      expect(shellSrc(rel)).toMatch(/<Fold\s+anchored/)
    }
    const seam = shellSrc('../seam/Seam.tsx')
    expect(seam).toMatch(/export function SeamFoot/)
  })

  it('平滑不许变瞬移:`behavior` 一路传到写口', () => {
    const port = shellSrc('../viewport/scroll-port.ts')
    expect(port).toMatch(/setTop\(top: number, cause: GeometryCause, options\?: SetTopOptions\)/)
    expect(port).toMatch(/behavior === 'smooth' && typeof el\.scrollTo === 'function'/)
    const anchor = shellSrc('../viewport/anchor.ts')
    expect(anchor).toMatch(/this\.#port\.setTop\(landing, 'jump', \{ behavior: jump\.behavior \}\)/)
    expect(anchor).toMatch(/this\.dispatch\(\{ type: 'scrolled', gap \}\)/)
  })
})
