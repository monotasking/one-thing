import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../ThemeSettings', () => ({ ThemeSettings: () => null }))

import { AppearancePage } from '../AppearancePage'
import { useReadingStore } from '../../../reading/store'
import { DEFAULT_READING_AXES, READING_PRESETS, TYPOGRAPHY_DEFAULTS } from '../../../reading/types'
import { t } from '../../../i18n'

beforeEach(() => {
  localStorage.clear()
  useReadingStore.setState({ ...DEFAULT_READING_AXES })
})

const group = (labelKey: Parameters<typeof t>[0]) => screen.getByRole('radiogroup', { name: t(labelKey) })
const combo = (labelKey: Parameters<typeof t>[0]) => screen.getByRole('combobox', { name: t(labelKey) })
const slider = (labelKey: Parameters<typeof t>[0]) => screen.getByRole('slider', { name: t(labelKey) })
const pointer = (type: string, clientX = 0) => new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX })
const previewVar = (name: string) => screen.getByTestId('reading-sample').style.getPropertyValue(name)

function renderAdvanced() {
  render(<AppearancePage />)
  fireEvent.click(screen.getByTestId('reading-advanced'))
}

function layOut(el: HTMLElement) {
  el.getBoundingClientRect = () => ({ left: 0, right: 100, top: 0, bottom: 16, width: 100, height: 16, x: 0, y: 0, toJSON: () => ({}) })
}

describe('外观页的阅读一节', () => {
  it('五根滑杆与四格字体下拉都在,缺省落在改版前的那个数', () => {
    renderAdvanced()
    expect(slider('settings.readingFs').getAttribute('aria-valuenow')).toBe('15')
    expect(slider('settings.readingLeading').getAttribute('aria-valuenow')).toBe('1.75')
    expect(slider('settings.readingFlow').getAttribute('aria-valuenow')).toBe('1.25')
    expect(slider('settings.readingHeadingGap').getAttribute('aria-valuenow')).toBe('1')
    expect(slider('settings.readingMeasure').getAttribute('aria-valuenow')).toBe('87')
    expect(slider('settings.readingFs').getAttribute('aria-valuetext')).toBe(t('settings.readingPx', { n: 15 }))
    expect(slider('settings.readingFs').getAttribute('data-knob')).toBe('always')
    expect(combo('settings.readingBodyFont').textContent).toContain('Schibsted Grotesk')
    expect(combo('settings.readingCjkFont').textContent).toContain(t('settings.readingCjkNotoSans'))
    expect(combo('settings.readingHeadingFont').textContent).toContain(t('settings.readingHeadingSameAsBody'))
    expect(combo('settings.readingMonoFont').textContent).toContain('JetBrains Mono')
  })

  it('方向键走一格当场写进阅读设置,数里没有浮点尾巴', () => {
    renderAdvanced()
    fireEvent.keyDown(slider('settings.readingLeading'), { key: 'ArrowRight' })
    fireEvent.keyDown(slider('settings.readingHeadingGap'), { key: 'ArrowLeft' })
    expect(useReadingStore.getState().leading).toBe(1.8)
    expect(useReadingStore.getState().headingGap).toBe(0.95)
    expect(screen.getByTestId('reading-sample').style.getPropertyValue('--pr-lh')).toBe('1.8')
  })

  it('行宽按聊天栏的百分比算,拖到最右是 100%', () => {
    renderAdvanced()
    fireEvent.keyDown(slider('settings.readingMeasure'), { key: 'End' })
    expect(useReadingStore.getState().measure).toBe(100)
    expect(slider('settings.readingMeasure').getAttribute('aria-valuetext')).toBe(t('settings.readingMeasurePercent', { n: 100 }))
    expect(previewVar('--pr-measure')).toBe('100%')
  })

  it('三档在上面,缺省是标准;滑杆收在「高级」里,平时收着', () => {
    render(<AppearancePage />)
    const presets = group('settings.readingPreset')
    expect(within(presets).getByRole('radio', { name: t('settings.readingPresetStandard') }).getAttribute('aria-checked')).toBe('true')
    expect(screen.queryByRole('slider', { name: t('settings.readingFs') })).toBeNull()
    expect(screen.getByTestId('reading-advanced').getAttribute('aria-expanded')).toBe('false')
  })

  it('选一档就把四个数换成那一档,滑杆跟着走', () => {
    renderAdvanced()
    fireEvent.click(within(group('settings.readingPreset')).getByRole('radio', { name: t('settings.readingPresetRelaxed') }))
    expect(useReadingStore.getState()).toMatchObject(READING_PRESETS.relaxed)
    expect(slider('settings.readingFs').getAttribute('aria-valuenow')).toBe('17')
    expect(previewVar('--pr-fs')).toBe('17px')
  })

  it('拖过之后哪一档都不亮,仍然能用 Tab 走进这一组', () => {
    renderAdvanced()
    fireEvent.keyDown(slider('settings.readingFlow'), { key: 'ArrowRight' })
    const radios = within(group('settings.readingPreset')).getAllByRole('radio')
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false'])
    expect(radios[0].tabIndex).toBe(0)
  })

  it('打开时已经不是任何一档,「高级」自己展开', () => {
    useReadingStore.setState({ flow: 2 })
    render(<AppearancePage />)
    expect(screen.getByTestId('reading-advanced').getAttribute('aria-expanded')).toBe('true')
  })

  it('拖动时只改预览和读数,松手才写进阅读设置', () => {
    renderAdvanced()
    const bar = slider('settings.readingFs')
    layOut(bar)
    fireEvent(bar, pointer('pointerdown', 50))
    expect(previewVar('--pr-fs')).toBe('17px')
    expect(useReadingStore.getState().fontSize).toBe(15)
    act(() => {
      window.dispatchEvent(pointer('pointermove', 100))
    })
    expect(previewVar('--pr-fs')).toBe('22px')
    expect(screen.getByText(t('settings.readingPx', { n: 22 }))).toBeTruthy()
    expect(useReadingStore.getState().fontSize).toBe(15)
    act(() => {
      bar.dispatchEvent(pointer('pointerup', 100))
    })
    expect(useReadingStore.getState().fontSize).toBe(22)
    expect(previewVar('--pr-fs')).toBe('22px')
  })

  it('拖到一半取消,预览回到原来的数,阅读设置没动过', () => {
    renderAdvanced()
    const bar = slider('settings.readingFlow')
    layOut(bar)
    fireEvent(bar, pointer('pointerdown', 100))
    expect(previewVar('--pr-flow-k')).toBe('3')
    act(() => {
      bar.dispatchEvent(pointer('pointercancel'))
    })
    expect(previewVar('--pr-flow-k')).toBe('1.25')
    expect(useReadingStore.getState().flow).toBe(1.25)
    expect(bar.getAttribute('aria-valuenow')).toBe('1.25')
  })

  it('下拉里选一种字体就换成那一种,每一项用它自己的字体画', () => {
    renderAdvanced()
    fireEvent.click(combo('settings.readingBodyFont'))
    const lora = screen.getByRole('option', { name: 'Lora' })
    expect(lora.querySelector<HTMLElement>('[style]')?.style.fontFamily).toContain("'Lora'")
    fireEvent.click(lora)
    expect(useReadingStore.getState().bodyFont).toBe('lora')
  })

  it('样例用的是聊天正文同一套排版', () => {
    renderAdvanced()
    const sample = screen.getByTestId('reading-sample')
    expect(sample.querySelector('.typeset')).not.toBe(null)
    expect(within(sample).getByRole('heading', { level: 2 })).toBeTruthy()
    expect(sample.querySelector('pre, [data-slot="block"]')).not.toBe(null)
  })

  it('样例的标题前面有文字,标题上下的距离都看得见', () => {
    renderAdvanced()
    const row = screen.getByTestId('reading-sample').querySelector('.typeset')
    expect(row?.firstElementChild?.tagName).toBe('P')
    expect(row?.children[1]?.tagName).toBe('H2')
    expect(row?.children[2]?.tagName).toBe('P')
    expect(screen.getByTestId('reading-sample').hasAttribute('data-reading-preview')).toBe(true)
  })

  it('预览排在所有控件前面', () => {
    renderAdvanced()
    const sample = screen.getByTestId('reading-sample')
    expect(sample.compareDocumentPosition(slider('settings.readingFs')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('恢复默认在缺省时按不下去,改过之后按下去只把排版放回缺省', () => {
    renderAdvanced()
    const reset = screen.getByRole('button', { name: t('settings.readingReset') })
    expect((reset as HTMLButtonElement).disabled).toBe(true)
    fireEvent.keyDown(slider('settings.readingFs'), { key: 'End' })
    fireEvent.click(within(group('settings.motion')).getByRole('radio', { name: t('settings.motionNone') }))
    expect((reset as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(reset)
    const state = useReadingStore.getState()
    for (const key of Object.keys(TYPOGRAPHY_DEFAULTS) as Array<keyof typeof TYPOGRAPHY_DEFAULTS>) {
      expect(state[key]).toBe(TYPOGRAPHY_DEFAULTS[key])
    }
    expect(state.motion).toBe('none')
    expect((reset as HTMLButtonElement).disabled).toBe(true)
  })
})
