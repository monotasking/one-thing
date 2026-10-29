import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../ThemeSettings', () => ({ ThemeSettings: () => null }))

import { AppearancePage } from '../AppearancePage'
import { useReadingStore } from '../../../reading/store'
import { DEFAULT_READING_AXES, TYPOGRAPHY_DEFAULTS } from '../../../reading/types'
import { t } from '../../../i18n'

beforeEach(() => {
  localStorage.clear()
  useReadingStore.setState({ ...DEFAULT_READING_AXES })
})

const group = (labelKey: Parameters<typeof t>[0]) => screen.getByRole('radiogroup', { name: t(labelKey) })
const combo = (labelKey: Parameters<typeof t>[0]) => screen.getByRole('combobox', { name: t(labelKey) })

describe('外观页的阅读一节', () => {
  it('四根分段轴与四格字体下拉都在,缺省落在改版前的那一档', () => {
    render(<AppearancePage />)
    expect(within(group('settings.readingFs')).getByRole('radio', { name: t('settings.readingFsMd') }).getAttribute('aria-checked')).toBe('true')
    expect(within(group('settings.readingLeading')).getAllByRole('radio')).toHaveLength(3)
    expect(within(group('settings.readingFlow')).getAllByRole('radio')).toHaveLength(3)
    expect(within(group('settings.readingMeasure')).getAllByRole('radio')).toHaveLength(5)
    expect(combo('settings.readingBodyFont').textContent).toContain('Schibsted Grotesk')
    expect(combo('settings.readingCjkFont').textContent).toContain(t('settings.readingCjkNotoSans'))
    expect(combo('settings.readingHeadingFont').textContent).toContain(t('settings.readingHeadingSameAsBody'))
    expect(combo('settings.readingMonoFont').textContent).toContain('JetBrains Mono')
  })

  it('点一档当场写进阅读设置', () => {
    render(<AppearancePage />)
    fireEvent.click(within(group('settings.readingLeading')).getByRole('radio', { name: t('settings.readingLeadingLoose') }))
    fireEvent.click(within(group('settings.readingMeasure')).getByRole('radio', { name: t('settings.readingMeasureFull') }))
    expect(useReadingStore.getState().leading).toBe('loose')
    expect(useReadingStore.getState().measure).toBe('full')
  })

  it('下拉里选一种字体就换成那一种,每一项用它自己的字体画', () => {
    render(<AppearancePage />)
    fireEvent.click(combo('settings.readingBodyFont'))
    const lora = screen.getByRole('option', { name: 'Lora' })
    expect(lora.querySelector<HTMLElement>('[style]')?.style.fontFamily).toContain("'Lora'")
    fireEvent.click(lora)
    expect(useReadingStore.getState().bodyFont).toBe('lora')
  })

  it('样例用的是聊天正文同一套排版', () => {
    render(<AppearancePage />)
    const sample = screen.getByTestId('reading-sample')
    expect(sample.querySelector('.typeset')).not.toBe(null)
    expect(within(sample).getByRole('heading', { level: 2 })).toBeTruthy()
    expect(sample.querySelector('pre, [data-slot="block"]')).not.toBe(null)
  })

  it('恢复默认在缺省时按不下去,改过之后按下去只把排版放回缺省', () => {
    render(<AppearancePage />)
    const reset = screen.getByRole('button', { name: t('settings.readingReset') })
    expect((reset as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(within(group('settings.readingFs')).getByRole('radio', { name: t('settings.readingFsXl') }))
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
