import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { KeymapSettings } from '../KeymapSettings'
import { useKeymapStore } from '../../keymap/store'
import { useStageStore } from '../../stage/store'
import { zh } from '../../i18n/zh'
import type { Combo } from '../../keymap/types'


const MOD_I: Combo[] = [{ meta: true, key: 'i' }]

const DETAIL_LABEL = zh['files.detailAction']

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

const rowOf = (container: HTMLElement, id: string) => container.querySelector(`[data-key-slot="${id}"]`)!.closest('[data-dense]') as HTMLElement
const helpIn = (row: HTMLElement) => row.querySelector<HTMLElement>(`button[aria-label="${zh['common.help']}"]`)

describe('设置页快捷键区:按用途分组,能按名字也能按键搜', () => {
  it('每一组有自己的标题,搜不到时说没有', () => {
    render(<KeymapSettings />)
    for (const key of ['keymap.groupPanels', 'keymap.groupTabs', 'keymap.groupContent'] as const) expect(screen.getByRole('heading', { name: zh[key] })).toBeTruthy()
    fireEvent.change(screen.getByTestId('keymap-search'), { target: { value: '不会有这一条' } })
    expect(screen.getByText(zh['keymap.searchEmpty'])).toBeTruthy()
  })

  it('搜按键只留下绑着这个键的', () => {
    const { container } = render(<KeymapSettings />)
    const all = container.querySelectorAll('[data-key-slot]').length
    const keys = [...container.querySelectorAll('[data-key-slot="view.find"] kbd')].map((el) => el.textContent).join('')
    fireEvent.change(screen.getByTestId('keymap-search'), { target: { value: keys } })
    const left = [...container.querySelectorAll('[data-key-slot]')].map((el) => el.getAttribute('data-key-slot'))
    expect(left).toContain('view.find')
    expect(left.length).toBeLessThan(all)
  })
})

describe('设置页快捷键区:共键说得出口', () => {
  it('出厂档下「阅读排版」那一行没有共键提示(它出厂不绑键)', () => {
    const { container } = render(<KeymapSettings />)
    expect(helpIn(rowOf(container, 'reading.typography'))).toBeNull()
  })

  it('把「阅读排版」改绑到 ⌘I:那一行的「?」说出「与『详情』共用这个键」,而且**不拦写入**', async () => {
    useKeymapStore.setState({ overrides: { 'reading.typography': MOD_I } })
    const { container } = render(<KeymapSettings />)
    expect(helpIn(rowOf(container, 'files.detail'))).toBeTruthy()
    fireEvent.mouseOver(helpIn(rowOf(container, 'reading.typography'))!)
    expect((await screen.findByRole('tooltip')).textContent).toContain(zh['keymap.sharedChord'].replace('{name}', DETAIL_LABEL))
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

  it('换到 VS Code 组之后,命令面板那一行当场画成 ⌘⇧P', () => {
    const { container } = render(<KeymapSettings />)
    const slotOf = () =>
      container.querySelector('[data-key-slot="workspace.palette"]') as HTMLElement
    expect(slotOf().textContent).toContain('W')
    act(() => void useKeymapStore.getState().setProfile('vscode'))
    expect(slotOf().textContent).toContain('P')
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
