import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { KeymapSettings } from '../KeymapSettings'
import { FOCUS_SCOPES } from '../../focus/scopes'
import { useKeymapStore } from '../../keymap/store'
import { useStageStore } from '../../stage/store'
import { zh } from '../../i18n/zh'
import type { Combo } from '../../keymap/types'


const MOD_I: Combo[] = [{ meta: true, key: 'i' }]

const FILES_LABEL = zh[FOCUS_SCOPES.files.labelKey]
const DETAIL_LABEL = zh['files.detailAction']
const READING_LABEL = zh['settings.readingTypography']

beforeEach(() => {
  cleanup()
  act(() => {
    useStageStore.setState({ locale: 'zh' })
    useKeymapStore.setState({ overrides: {}, profileId: 'default', userProfiles: [] })
  })
})

afterEach(() => {
  cleanup()
  act(() => {
    useKeymapStore.setState({ overrides: {}, profileId: 'default', userProfiles: [] })
  })
})

describe('设置页快捷键区:「谁答」那一列', () => {
  it('跟随焦点那一节在场,而且「详情」那一行说得出是**文件**答的', () => {
    render(<KeymapSettings />)
    expect(screen.getByText(zh['keymap.sectionScoped'])).toBeTruthy()
    const expected = zh['keymap.answerer']
      .replace('{scope}', FILES_LABEL)
      .replace('{action}', DETAIL_LABEL)
    expect(screen.getByText(expected)).toBeTruthy()
  })

  it('**一条命令三个响应者**:⌘F 那一行同时列出浏览器 / 终端 / 查看器', () => {
    render(<KeymapSettings />)
    for (const [scopeKey, actionKey] of [
      ['item.browser', 'browser.find'],
      ['item.terminal', 'terminal.find'],
      ['viewer.label', 'viewer.findLabel'],
    ] as const) {
      const line = zh['keymap.answerer']
        .replace('{scope}', zh[scopeKey])
        .replace('{action}', zh[actionKey])
      expect(screen.getByText(line), line).toBeTruthy()
    }
  })

  it('填的是作用域的 labelKey(人读的名字),不是它的 id', () => {
    render(<KeymapSettings />)
    const line = screen.getByText(
      new RegExp(zh['keymap.answerer'].replace('{scope}', '.+').replace('{action}', DETAIL_LABEL)),
    )
    expect(line.textContent ?? '').toContain(FILES_LABEL)
    expect(line.textContent ?? '').not.toMatch(/files/)
    expect(FILES_LABEL).not.toBe('files')
  })

  it('「⌘P 在终端里交给终端」说得出口(认领不是命令,但不许静默)', () => {
    render(<KeymapSettings />)
    const line = zh['keymap.answerer']
      .replace('{scope}', zh['item.terminal'])
      .replace('{action}', zh['terminal.keyToPty'])
    expect(screen.getAllByText(line).length).toBeGreaterThan(0)
  })
})

describe('设置页快捷键区:共键说得出口', () => {
  it('出厂档下「阅读排版」那一行没有共键提示(它出厂不绑键)', () => {
    render(<KeymapSettings />)
    const shared = zh['keymap.sharedChord'].replace('{name}', DETAIL_LABEL)
    expect(screen.queryByText(shared)).toBeNull()
  })

  it('把「阅读排版」改绑到 ⌘I:那一行说出「与『详情』共用这个键」,而且**不拦写入**', () => {
    useKeymapStore.setState({ overrides: { 'reading.typography': MOD_I } })
    render(<KeymapSettings />)
    expect(
      screen.getByText(zh['keymap.sharedChord'].replace('{name}', DETAIL_LABEL)),
    ).toBeTruthy()
    expect(screen.getByText(zh['keymap.sharedChord'].replace('{name}', READING_LABEL))).toBeTruthy()
    expect(screen.getAllByText('I').length).toBeGreaterThan(0)
  })

  it('「详情」那一行同时画出 ⌘I 与 ⌘↵,每一枚各带一颗删钮', () => {
    const { container } = render(<KeymapSettings />)
    const slot = container.querySelector('[data-key-slot="files.detail"]') as HTMLElement
    expect(slot).toBeTruthy()
    expect(slot.textContent).toContain('I')
    expect(slot.textContent).toContain('↵')
    expect(screen.getAllByLabelText(new RegExp(`^删掉「${DETAIL_LABEL}」的 `))).toHaveLength(2)
    expect(
      screen.getByLabelText(zh['keymap.recordOf'].replace('{name}', DETAIL_LABEL)),
    ).toBeTruthy()
  })
})

describe('设置页快捷键区:键位组', () => {
  it('顶上那格选择器列出内置三组,默认那一格的名字走字典', () => {
    render(<KeymapSettings />)
    const picker = screen.getByLabelText(zh['keymap.profileLabel'])
    expect(picker.textContent).toContain(zh['keymap.profileDefault'])
  })

  it('换到 VS Code 组之后,命令面板那一行当场画成 ⌘⇧P,并说出这一行来自哪一组', () => {
    const { container } = render(<KeymapSettings />)
    const slotOf = () =>
      container.querySelector('[data-key-slot="workspace.palette"]') as HTMLElement
    expect(slotOf().textContent).toContain('W')
    act(() => void useKeymapStore.getState().setProfile('vscode'))
    expect(slotOf().textContent).toContain('P')
    expect(screen.getAllByText(zh['keymap.fromProfile'].replace('{name}', 'VS Code')).length)
      .toBeGreaterThan(0)
  })

  it('删掉一枚键面:剩下的那一枚还在,而且这一行随即出现「恢复默认」', () => {
    const { container } = render(<KeymapSettings />)
    const slotOf = () => container.querySelector('[data-key-slot="files.detail"]') as HTMLElement
    expect(screen.getAllByLabelText(new RegExp(`^删掉「${DETAIL_LABEL}」的 `))).toHaveLength(2)
    act(() => void fireEvent.click(screen.getAllByLabelText(new RegExp(`^删掉「${DETAIL_LABEL}」的 `))[0]))
    expect(screen.getAllByLabelText(new RegExp(`^删掉「${DETAIL_LABEL}」的 `))).toHaveLength(1)
    expect(slotOf().textContent).toContain('↵')
    expect(
      screen.getByLabelText(zh['keymap.resetOf'].replace('{name}', DETAIL_LABEL)),
    ).toBeTruthy()
  })
})

describe('设置页快捷键区:导入的报告', () => {
  it('导入一份读得懂一半的文件:生效的生效,读不懂的逐条说出来', async () => {
    const { container } = render(<KeymapSettings />)
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    const text = JSON.stringify({
      name: '半份',
      bindings: { 'reading.typography': 'cmd+alt+y', 'no.such.command': 'cmd+z', 'workspace.palette': 'hyper+q' },
    })
    const file = new File([text], 'half.json', { type: 'application/json' })
    Object.defineProperty(file, 'text', { value: async () => text })
    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } })
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(screen.getByText(/已导入「半份」:1 条生效/)).toBeTruthy()
    expect(screen.getByText(/no\.such\.command/)).toBeTruthy()
    expect(screen.getByText(/hyper\+q/)).toBeTruthy()
    const slot = container.querySelector('[data-key-slot="reading.typography"]') as HTMLElement
    expect(slot.textContent).toContain('Y')
    expect(useKeymapStore.getState().profileId).toBe('user:半份')
  })
})
