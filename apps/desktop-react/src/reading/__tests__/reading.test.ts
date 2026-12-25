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
  READING_HEADING_FONTS,
  READING_PRESETS,
  READING_MONO_FONTS,
  READING_PERSIST_VERSION,
  TYPOGRAPHY_DEFAULTS,
  clampReadingAxes,
  migrateReadingAxes,
  motionTier,
  readingPresetOf,
  readingVars,
} from '../types'

const stylesDir = path.resolve(__dirname, '../../styles')
const tokensCss = readFileSync(path.join(stylesDir, 'tokens.css'), 'utf-8')
const motionCss = readFileSync(path.join(stylesDir, 'motion.css'), 'utf-8')

function ruleFor(selector: string) {
  const at = tokensCss.indexOf(`${selector} {`)
  return at < 0 ? '' : tokensCss.slice(at, tokensCss.indexOf('}', at))
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

const metricsStyle = () => document.getElementById('onething-reading-vars')?.textContent ?? ''

beforeEach(() => {
  localStorage.clear()
  useReadingStore.setState({ ...DEFAULT_READING_AXES })
  stopReadingAxesForTest()
})

afterEach(() => {
  stopReadingAxesForTest()
  vi.restoreAllMocks()
})

describe('字体与动效档在 CSS 里都真有一条规则', () => {
  const tables = [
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

  it('标题字体选「同正文」就跟着正文走,中文部分始终跟着中文字体', () => {
    expect(ruleFor(":root[data-reading-heading-font='body']")).toContain('--pr-font-heading: var(--pr-font-body);')
    expect(ruleFor(":root[data-reading-heading-font='geist']")).toContain('var(--pr-font-cjk)')
  })
})

describe('数字轴落到变量', () => {
  it('缺省值与 tokens.css 的出厂值逐个相等', () => {
    const vars = readingVars(DEFAULT_READING_AXES)
    expect(vars).toEqual({ '--pr-fs': '17px', '--pr-lh': '1.75', '--pr-flow-k': '1.25', '--pr-heading-gap-k': '1', '--pr-measure': '87%' })
    const factory = tokensCss.slice(tokensCss.indexOf(':root {\n  --pr-fs:'), tokensCss.indexOf(':root,\n[data-reading-preview]'))
    for (const [name, value] of Object.entries(vars)) expect(factory).toContain(`${name}: ${value};`)
    const chosen = [
      ruleFor(`:root[data-reading-body-font='${DEFAULT_READING_AXES.bodyFont}']`),
      ruleFor(`:root[data-reading-cjk-font='${DEFAULT_READING_AXES.cjkFont}']`),
      ruleFor(`:root[data-reading-heading-font='${DEFAULT_READING_AXES.headingFont}']`),
      ruleFor(`:root[data-reading-mono-font='${DEFAULT_READING_AXES.monoFont}']`),
    ]
    for (const rule of chosen) expect(factory).toContain(rule.slice(rule.indexOf('--pr-font-')).trim())
  })

  it('行宽是聊天栏宽度的百分比', () => {
    expect(readingVars({ ...DEFAULT_READING_AXES, measure: 100 })['--pr-measure']).toBe('100%')
  })

  it('由它们算出来的变量同时写在根上和预览上,预览换了数才算得出自己的值', () => {
    const derived = ruleFor(':root,\n[data-reading-preview]')
    for (const line of [
      '--pr-flow: calc(var(--pr-flow-k) * 1em);',
      '--pr-heading-gap: calc(var(--pr-heading-gap-k) * 1em);',
      '--pr-col: var(--pr-measure);',
      '--pr-h2-btm: var(--pr-heading-gap);',
      '--pr-h3-btm: var(--pr-heading-gap);',
      '--code-fs: calc(var(--pr-fs) - 2px);',
      '--code-line-h: round(calc(var(--code-fs) * 1.7), 1px);',
    ]) {
      expect(derived).toContain(line)
    }
  })

  it('三档里标准就是出厂值,四个数认得出是哪一档,拖过就不是任何一档', () => {
    expect(readingPresetOf(DEFAULT_READING_AXES)).toBe('standard')
    expect(readingPresetOf(READING_PRESETS.compact)).toBe('compact')
    expect(readingPresetOf(READING_PRESETS.relaxed)).toBe('relaxed')
    expect(readingPresetOf({ ...READING_PRESETS.relaxed, flow: 1.5 })).toBeUndefined()
  })

  it('选一档只换字号、行高、段距、标题下方,行宽与字体留着', () => {
    const store = useReadingStore.getState()
    store.setMeasure(70)
    store.setBodyFont('lora')
    store.setPreset('relaxed')
    const after = useReadingStore.getState()
    expect(after).toMatchObject({ ...READING_PRESETS.relaxed, measure: 70, bodyFont: 'lora' })
  })
})

describe('贴到 documentElement', () => {
  it('缺省就是出厂的样子:数字进样式表,字体与动效各一个属性', () => {
    applyReadingAxes(DEFAULT_READING_AXES, false)
    const root = document.documentElement
    expect(metricsStyle()).toBe(':root:root { --pr-fs: 17px; --pr-lh: 1.75; --pr-flow-k: 1.25; --pr-heading-gap-k: 1; --pr-measure: 87%; }')
    expect(root.getAttribute('data-reading-body-font')).toBe('dm-sans')
    expect(root.getAttribute('data-reading-cjk-font')).toBe('songti')
    expect(root.getAttribute('data-reading-heading-font')).toBe('lora')
    expect(root.getAttribute('data-reading-mono-font')).toBe('ibm-plex-mono')
    expect(root.getAttribute('data-motion-tier')).toBe('standard')
    expect(root.getAttribute('style')).toBe(null)
  })

  it('改了数就换样式表里那个数,不长出第二张表', () => {
    applyReadingAxes(DEFAULT_READING_AXES, false)
    applyReadingAxes({ ...DEFAULT_READING_AXES, fontSize: 18, leading: 1.9, headingGap: 1.5, measure: 100, bodyFont: 'lora' }, false)
    expect(metricsStyle()).toContain('--pr-fs: 18px;')
    expect(metricsStyle()).toContain('--pr-lh: 1.9;')
    expect(metricsStyle()).toContain('--pr-heading-gap-k: 1.5;')
    expect(metricsStyle()).toContain('--pr-measure: 100%;')
    expect(document.querySelectorAll('#onething-reading-vars')).toHaveLength(1)
    expect(document.documentElement.getAttribute('data-reading-body-font')).toBe('lora')
  })

  it('探针把生效的动效档与排版值说出来,真机门读的就是它', () => {
    const probe = applyReadingAxes({ ...DEFAULT_READING_AXES, motion: 'calm', motionChosen: true }, true)
    expect(probe.applied).toBe(true)
    expect(probe.motion).toBe('calm')
    expect(window.__reading?.typography?.['--pr-fs']).toBe('17px')
    expect(window.__reading?.typography?.['data-reading-body-font']).toBe('dm-sans')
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
  it('改一个数就落盘,存盘版本是 5', () => {
    useReadingStore.getState().setFontSize(16)
    useReadingStore.getState().setMeasure(90)
    useReadingStore.getState().setHeadingGap(1.5)
    const saved = JSON.parse(localStorage.getItem('onething.reading') ?? 'null')
    expect(saved.version).toBe(READING_PERSIST_VERSION)
    expect(READING_PERSIST_VERSION).toBe(5)
    expect(saved.state.fontSize).toBe(16)
    expect(saved.state.measure).toBe(90)
    expect(saved.state.headingGap).toBe(1.5)
  })

  it('恢复默认只动排版那几项,动效档留着', () => {
    const store = useReadingStore.getState()
    store.setFontSize(18)
    store.setHeadingGap(2)
    store.setBodyFont('lora')
    store.setMotion('none')
    useReadingStore.getState().resetTypography()
    const after = readingAxes(useReadingStore.getState())
    expect(after).toEqual({ ...TYPOGRAPHY_DEFAULTS, motion: 'none', motionChosen: true })
  })

  it('存盘里认不出的值钳回默认,缺席也是默认', () => {
    const clamped = clampReadingAxes({ fontSize: '99' as never, leading: 'wide' as never, flow: Number.NaN, measure: 'huge' as never, bodyFont: 'comic' as never, motion: 'wild' as never, motionChosen: 'yes' as never })
    expect(clamped).toEqual(DEFAULT_READING_AXES)
    expect(clampReadingAxes(undefined)).toEqual(DEFAULT_READING_AXES)
  })

  it('范围外的数钳到边上', () => {
    const clamped = clampReadingAxes({ fontSize: 99, leading: 0.1, flow: 9, headingGap: 0, measure: 500 })
    expect(clamped).toMatchObject({ fontSize: 22, leading: 1.3, flow: 3, headingGap: 0.25, measure: 100 })
    expect(clampReadingAxes({ measure: 10 }).measure).toBe(50)
  })

  it('v4 存盘的行宽是字数,换不成百分比:满幅落到 100%,其余落到出厂的 87%', () => {
    expect(migrateReadingAxes({ fontSize: 16, measure: 56 }, 4)).toEqual({ fontSize: 16, measure: 87 })
    expect(migrateReadingAxes({ measure: 'full' }, 4)).toEqual({ measure: 100 })
  })

  it('v3 存盘的档位换成原来那个数', () => {
    expect(migrateReadingAxes({ fontSize: '14', leading: 'tight', flow: 'compact', measure: '60' }, 3)).toEqual({ fontSize: 14, leading: 1.6, flow: 1, measure: 87 })
    expect(migrateReadingAxes({ fontSize: '15', leading: 'regular', flow: 'regular', measure: '80' }, 3)).toEqual({ fontSize: 15, leading: 1.75, flow: 1.25, measure: 87 })
    expect(migrateReadingAxes({ fontSize: '18', leading: 'loose', flow: 'airy', measure: 'full' }, 3)).toEqual({ fontSize: 18, leading: 1.9, flow: 2, measure: 100 })
  })

  it('v2 存盘的密度与列宽走完前面几步再换成数', () => {
    const v2 = { fontSize: '17', density: 'compact', column: 'wide', motion: 'calm', motionChosen: true }
    expect(migrateReadingAxes(v2, 2)).toEqual({ fontSize: 18, leading: 1.6, flow: 1, measure: 87, motion: 'calm', motionChosen: true })
    expect(migrateReadingAxes({ density: 'comfortable', column: 'standard' }, 2)).toMatchObject({ leading: 1.75, flow: 1.25, measure: 87 })
    expect(migrateReadingAxes({ density: 'relaxed', column: 'full' }, 2)).toMatchObject({ leading: 1.9, flow: 2, measure: 100 })
  })

  it('v1 存盘先按同一格搬字号:旧的标准 14 落到新的标准 15', () => {
    expect(migrateReadingAxes({ fontSize: '14', density: 'comfortable', column: 'standard' }, 1)).toMatchObject({ fontSize: 15, leading: 1.75, flow: 1.25, measure: 87 })
    expect(['13', '14', '15', '16'].map((fontSize) => (migrateReadingAxes({ fontSize }, 1) as { fontSize: number }).fontSize)).toEqual([14, 15, 16, 18])
  })

  it('已经是 v4 的存盘、认不出的旧值与非对象原样交回,野值留给 merge 那一道钳', () => {
    expect(migrateReadingAxes({ fontSize: 15.5, leading: 1.7 }, 4)).toEqual({ fontSize: 15.5, leading: 1.7 })
    expect(migrateReadingAxes({ leading: 'cozy', density: 'cozy' }, 2)).toEqual({ leading: 'cozy' })
    expect(migrateReadingAxes(null, 1)).toBeNull()
  })

  it('真从 v3 的存盘水合:数都对,标题下方是缺省', async () => {
    localStorage.setItem('onething.reading', JSON.stringify({ state: { fontSize: '18', leading: 'loose', flow: 'airy', measure: '90', bodyFont: 'lora' }, version: 3 }))
    await useReadingStore.persist.rehydrate()
    expect(readingAxes(useReadingStore.getState())).toMatchObject({ fontSize: 18, leading: 1.9, flow: 2, measure: 87, headingGap: 1, bodyFont: 'lora' })
  })
})

describe('开工:贴一次,然后跟着 store 与系统偏好走', () => {
  it('startReadingAxes 当场把当下的值贴上', () => {
    useReadingStore.setState({ ...DEFAULT_READING_AXES, fontSize: 14, flow: 2 })
    const probe = startReadingAxes()
    expect(probe.applied).toBe(true)
    expect(metricsStyle()).toContain('--pr-fs: 14px;')
    expect(metricsStyle()).toContain('--pr-flow-k: 2;')
  })

  it('订上之后设置面改一个数屏幕就跟着换,不必再手动贴一次', async () => {
    startReadingAxes()
    useReadingStore.getState().setLeading(1.6)
    await nextFrame()
    expect(metricsStyle()).toContain('--pr-lh: 1.6;')
    useReadingStore.getState().setMotion('none')
    await nextFrame()
    expect(document.documentElement.getAttribute('data-motion-tier')).toBe('none')
  })

  it('改一个数时留到下一帧开头才贴,点击处理与 React 提交里不逼整页重排', async () => {
    startReadingAxes()
    useReadingStore.getState().setFontSize(18)
    expect(metricsStyle()).toContain('--pr-fs: 17px;')
    await nextFrame()
    expect(metricsStyle()).toContain('--pr-fs: 18px;')
  })

  it('同一帧里连改几次只贴一次', async () => {
    startReadingAxes()
    const setAttribute = vi.spyOn(document.documentElement, 'setAttribute')
    useReadingStore.getState().setBodyFont('lora')
    useReadingStore.getState().setBodyFont('inter')
    useReadingStore.getState().setFlow(2)
    await nextFrame()
    expect(setAttribute.mock.calls.filter(([name]) => name === 'data-reading-body-font')).toEqual([['data-reading-body-font', 'inter']])
    expect(metricsStyle()).toContain('--pr-flow-k: 2;')
  })

  it('数没变时不重写样式表,换字体不引起第二次样式失效', async () => {
    startReadingAxes()
    const style = document.getElementById('onething-reading-vars')
    let writes = 0
    const watcher = new MutationObserver((records) => {
      writes += records.length
    })
    watcher.observe(style as Node, { childList: true, characterData: true, subtree: true })
    useReadingStore.getState().setBodyFont('lora')
    await nextFrame()
    await Promise.resolve()
    watcher.disconnect()
    expect(writes).toBe(0)
  })

  it('停下来时还没贴的那一帧一起取消', async () => {
    startReadingAxes()
    useReadingStore.getState().setFontSize(18)
    stopReadingAxesForTest()
    await nextFrame()
    expect(metricsStyle()).toBe('')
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
