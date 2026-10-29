import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { useReadingStore, effectiveMotionTier, readingAxes } from '../store'
import { applyReadingAxes, startReadingAxes, stopReadingAxesForTest } from '../apply'
import {
  DEFAULT_READING_AXES,
  MOTION_TIERS,
  READING_BODY_FONTS,
  READING_CJK_FONTS,
  READING_FLOWS,
  READING_FONT_SIZES,
  READING_HEADING_FONTS,
  READING_LEADINGS,
  READING_MEASURES,
  READING_MONO_FONTS,
  READING_PERSIST_VERSION,
  TYPOGRAPHY_DEFAULTS,
  clampReadingAxes,
  migrateReadingAxes,
  motionTier,
} from '../types'

const stylesDir = path.resolve(__dirname, '../../styles')
const tokensCss = readFileSync(path.join(stylesDir, 'tokens.css'), 'utf-8')
const motionCss = readFileSync(path.join(stylesDir, 'motion.css'), 'utf-8')

function ruleFor(selector: string) {
  const at = tokensCss.indexOf(`${selector} {`)
  return at < 0 ? '' : tokensCss.slice(at, tokensCss.indexOf('}', at))
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

beforeEach(() => {
  localStorage.clear()
  useReadingStore.setState({ ...DEFAULT_READING_AXES })
  stopReadingAxesForTest()
})

afterEach(() => {
  stopReadingAxesForTest()
  vi.restoreAllMocks()
})

describe('每一档在 CSS 里都真有一条规则', () => {
  const tables = [
    ['data-reading-fs', READING_FONT_SIZES],
    ['data-reading-leading', READING_LEADINGS],
    ['data-reading-flow', READING_FLOWS],
    ['data-reading-measure', READING_MEASURES],
    ['data-reading-body-font', READING_BODY_FONTS],
    ['data-reading-cjk-font', READING_CJK_FONTS],
    ['data-reading-heading-font', READING_HEADING_FONTS],
    ['data-reading-mono-font', READING_MONO_FONTS],
  ] as const

  it.each(tables)('%s 的每一个档值都有自己的规则', (attr, values) => {
    for (const value of values) expect(ruleFor(`:root[${attr}='${value}']`)).not.toBe('')
  })

  it('动效档:calm 与 none 各有一块,standard 就是原值所以没有', () => {
    expect(motionCss).toContain(":root[data-motion-tier='calm']")
    expect(motionCss).toContain(":root[data-motion-tier='none']")
    expect(MOTION_TIERS).toEqual(['standard', 'calm', 'none'])
  })

  it('字号四档与 typeset 相同:14 / 15 / 16 / 18', () => {
    expect(READING_FONT_SIZES).toEqual(['14', '15', '16', '18'])
    for (const value of READING_FONT_SIZES) expect(ruleFor(`:root[data-reading-fs='${value}']`)).toContain(`--pr-fs: ${value}px;`)
  })

  it('行高三档是 typeset 的紧 1.6 / 标准 1.75 / 松 1.9', () => {
    expect(ruleFor(":root[data-reading-leading='tight']")).toContain('--pr-lh: 1.6;')
    expect(ruleFor(":root[data-reading-leading='regular']")).toContain('--pr-lh: 1.75;')
    expect(ruleFor(":root[data-reading-leading='loose']")).toContain('--pr-lh: 1.9;')
  })

  it('段距三档是 typeset 的紧凑 1em / 标准 1.25em / 舒展 2em', () => {
    expect(ruleFor(":root[data-reading-flow='compact']")).toContain('--pr-flow-k: 1;')
    expect(ruleFor(":root[data-reading-flow='regular']")).toContain('--pr-flow-k: 1.25;')
    expect(ruleFor(":root[data-reading-flow='airy']")).toContain('--pr-flow-k: 2;')
  })

  it('行宽按字号折成固定的长度,输入框与目录条读到的是同一个数;满幅是 100%', () => {
    expect(tokensCss).toContain('--pr-col: calc(var(--pr-measure) * var(--pr-ch) * var(--pr-fs));')
    expect(ruleFor(":root[data-reading-measure='full']")).toContain('--pr-col: 100%;')
  })

  it('标题字体缺省跟着正文走,中文部分始终跟着中文字体', () => {
    expect(ruleFor(":root[data-reading-heading-font='body']")).toContain('--pr-font-heading: var(--pr-font-body);')
    expect(ruleFor(":root[data-reading-heading-font='geist']")).toContain('var(--pr-font-cjk)')
  })
})

describe('贴到 documentElement:每根轴一个属性', () => {
  it('缺省就是改版前的样子:15px、标准行高与段距、80 字宽、Schibsted Grotesk 加思源黑体、JetBrains Mono', () => {
    applyReadingAxes(DEFAULT_READING_AXES, false)
    const root = document.documentElement
    expect(root.getAttribute('data-reading-fs')).toBe('15')
    expect(root.getAttribute('data-reading-leading')).toBe('regular')
    expect(root.getAttribute('data-reading-flow')).toBe('regular')
    expect(root.getAttribute('data-reading-measure')).toBe('80')
    expect(root.getAttribute('data-reading-body-font')).toBe('schibsted')
    expect(root.getAttribute('data-reading-cjk-font')).toBe('noto-sans-sc')
    expect(root.getAttribute('data-reading-heading-font')).toBe('body')
    expect(root.getAttribute('data-reading-mono-font')).toBe('jetbrains-mono')
    expect(root.getAttribute('data-motion-tier')).toBe('standard')
  })

  it('换一档就换对应的那一个属性', () => {
    applyReadingAxes({ ...DEFAULT_READING_AXES, fontSize: '18', leading: 'loose', measure: 'full', bodyFont: 'lora' }, false)
    const root = document.documentElement
    expect(root.getAttribute('data-reading-fs')).toBe('18')
    expect(root.getAttribute('data-reading-leading')).toBe('loose')
    expect(root.getAttribute('data-reading-measure')).toBe('full')
    expect(root.getAttribute('data-reading-body-font')).toBe('lora')
  })

  it('探针把生效的动效档与排版档说出来,真机门读的就是它', () => {
    const probe = applyReadingAxes({ ...DEFAULT_READING_AXES, motion: 'calm', motionChosen: true }, true)
    expect(probe.applied).toBe(true)
    expect(probe.motion).toBe('calm')
    expect(window.__reading?.typography?.['data-reading-fs']).toBe('15')
  })
})

describe('动效档:用户选过就听用户的,没选过就听系统的', () => {
  it('没选过而且系统没要求时用存着的那一档', () => {
    expect(motionTier({ ...DEFAULT_READING_AXES, motion: 'standard' }, false)).toBe('standard')
  })

  it('没选过而系统要求减弱时是无', () => {
    expect(motionTier({ ...DEFAULT_READING_AXES, motion: 'standard' }, true)).toBe('none')
  })

  it('选过就压过系统,系统的减弱开关不再改写它', () => {
    expect(motionTier({ ...DEFAULT_READING_AXES, motion: 'standard', motionChosen: true }, true)).toBe('standard')
  })

  it('setMotion 同时记下亲手选过,系统要求减弱时面上仍显示用户选的那一档', () => {
    expect(useReadingStore.getState().motionChosen).toBe(false)
    useReadingStore.getState().setMotion('calm')
    expect(useReadingStore.getState().motionChosen).toBe(true)
    expect(effectiveMotionTier(useReadingStore.getState(), true)).toBe('calm')
  })
})

describe('存盘与迁移', () => {
  it('改一档就落盘,存盘版本是 3', () => {
    useReadingStore.getState().setFontSize('16')
    useReadingStore.getState().setMeasure('90')
    const saved = JSON.parse(localStorage.getItem('onething.reading') ?? 'null')
    expect(saved.version).toBe(READING_PERSIST_VERSION)
    expect(saved.state.fontSize).toBe('16')
    expect(saved.state.measure).toBe('90')
  })

  it('恢复默认只动排版那几项,动效档留着', () => {
    const store = useReadingStore.getState()
    store.setFontSize('18')
    store.setBodyFont('lora')
    store.setMotion('none')
    useReadingStore.getState().resetTypography()
    const after = readingAxes(useReadingStore.getState())
    expect(after).toEqual({ ...TYPOGRAPHY_DEFAULTS, motion: 'none', motionChosen: true })
  })

  it('存盘里认不出的值钳回默认,缺席也是默认', () => {
    const clamped = clampReadingAxes({ fontSize: '99' as never, leading: 'wide' as never, bodyFont: 'comic' as never, motion: 'wild' as never, motionChosen: 'yes' as never })
    expect(clamped).toEqual(DEFAULT_READING_AXES)
    expect(clampReadingAxes(undefined)).toEqual(DEFAULT_READING_AXES)
  })

  it('v2 存盘的密度拆成行高与段距,列宽换成字宽,17px 搬到 18px', () => {
    const v2 = { fontSize: '17', density: 'compact', column: 'wide', motion: 'calm', motionChosen: true }
    expect(migrateReadingAxes(v2, 2)).toEqual({ fontSize: '18', leading: 'tight', flow: 'compact', measure: '90', motion: 'calm', motionChosen: true })
    expect(migrateReadingAxes({ density: 'comfortable', column: 'standard' }, 2)).toMatchObject({ leading: 'regular', flow: 'regular', measure: '80' })
    expect(migrateReadingAxes({ density: 'relaxed', column: 'full' }, 2)).toMatchObject({ leading: 'loose', flow: 'airy', measure: 'full' })
  })

  it('v1 存盘先按同一格搬字号再走 v2 那一步:旧的标准 14 落到新的标准 15', () => {
    expect(migrateReadingAxes({ fontSize: '14', density: 'comfortable', column: 'standard' }, 1)).toMatchObject({ fontSize: '15', leading: 'regular', flow: 'regular', measure: '80' })
    expect(['13', '14', '15', '16'].map((fontSize) => (migrateReadingAxes({ fontSize }, 1) as { fontSize: string }).fontSize)).toEqual(['14', '15', '16', '18'])
  })

  it('已经是 v3 的存盘、认不出的旧值与非对象原样交回,野值留给 merge 那一道钳', () => {
    expect(migrateReadingAxes({ fontSize: '15', leading: 'loose' }, 3)).toEqual({ fontSize: '15', leading: 'loose' })
    expect(migrateReadingAxes({ fontSize: '99', density: 'cozy' }, 2)).toEqual({ fontSize: '99' })
    expect(migrateReadingAxes(null, 1)).toBeNull()
  })
})

describe('开工:贴一次,然后跟着 store 与系统偏好走', () => {
  it('startReadingAxes 当场把当下的档贴上', () => {
    useReadingStore.setState({ ...DEFAULT_READING_AXES, fontSize: '14', flow: 'airy' })
    const probe = startReadingAxes()
    expect(probe.applied).toBe(true)
    expect(document.documentElement.getAttribute('data-reading-fs')).toBe('14')
    expect(document.documentElement.getAttribute('data-reading-flow')).toBe('airy')
  })

  it('订上之后设置面改一档屏幕就跟着换,不必再手动贴一次', async () => {
    startReadingAxes()
    useReadingStore.getState().setLeading('tight')
    await nextFrame()
    expect(document.documentElement.getAttribute('data-reading-leading')).toBe('tight')
    useReadingStore.getState().setMotion('none')
    await nextFrame()
    expect(document.documentElement.getAttribute('data-motion-tier')).toBe('none')
  })

  it('改一档时属性留到下一帧开头才贴,点击处理与 React 提交里不逼整页重排', async () => {
    startReadingAxes()
    useReadingStore.getState().setFontSize('18')
    expect(document.documentElement.getAttribute('data-reading-fs')).toBe('15')
    await nextFrame()
    expect(document.documentElement.getAttribute('data-reading-fs')).toBe('18')
  })

  it('同一帧里连改几档只贴一次', async () => {
    startReadingAxes()
    const setAttribute = vi.spyOn(document.documentElement, 'setAttribute')
    useReadingStore.getState().resetTypography()
    useReadingStore.getState().setFontSize('16')
    useReadingStore.getState().setFlow('airy')
    await nextFrame()
    expect(setAttribute.mock.calls.filter(([name]) => name === 'data-reading-fs')).toEqual([['data-reading-fs', '16']])
    expect(document.documentElement.getAttribute('data-reading-flow')).toBe('airy')
  })

  it('停下来时还没贴的那一帧一起取消', async () => {
    startReadingAxes()
    useReadingStore.getState().setFontSize('18')
    stopReadingAxesForTest()
    await nextFrame()
    expect(document.documentElement.getAttribute('data-reading-fs')).toBe(null)
  })

  it('开两次不会订两份,第二次的订阅换掉第一次', async () => {
    startReadingAxes()
    startReadingAxes()
    const setAttribute = vi.spyOn(document.documentElement, 'setAttribute')
    useReadingStore.getState().setMonoFont('system')
    await nextFrame()
    expect(document.documentElement.getAttribute('data-reading-mono-font')).toBe('system')
    expect(setAttribute.mock.calls.filter(([name]) => name === 'data-reading-mono-font')).toHaveLength(1)
  })

  it('readingAxes 只交出各轴的值,不夹带 action', () => {
    expect(Object.keys(readingAxes(useReadingStore.getState())).sort()).toEqual(Object.keys(DEFAULT_READING_AXES).sort())
  })
})
