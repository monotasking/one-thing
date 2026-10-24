import { act, cleanup, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppShell } from '../components/AppShell'
import { COMPOSER_STRIPS } from '../composer/strips'
import { SettingsMock } from '../content/SettingsMock'
import { DEFAULT_SETTINGS_PAGE, SETTINGS_PAGES } from '../content/settings/pages'
import { useSettingsNav } from '../content/settings/store'
import { AppsPanel } from '../content/AppsPanel'
import { summonStageItem } from '../stage/open-item'
import { STAGE_ITEMS, itemAvailable } from '../stage/items'
import { useStageStore } from '../stage/store'
import { initialStageState } from '../stage/transitions'
import {
  backendHas,
  hasContractIn,
  LEGACY_RPC,
  settleBackendContracts,
  useBackendCapabilities,
  useBackendHas,
} from './backend-capabilities'

/**
 * **能力表**(S4-b 笔 12):旧后端全有;新后端只有 `backend.status` 答的那几份契约。Dock 瓦表、「所有应用」、设置页表、
 * 输入框顶条表与召唤一块瓦那一下都读它 —— 新后端下 B 组(检索、音乐、待办、宠物、ACP …)不画、不响。
 */

/** 今天的新后端(假服务商那一档)挂着的契约里与壳有关的那几份;没有 search / music / todo / memory / pet / acp / notes。 */
const NEXT_CONTRACTS = ['backend', 'session', 'models', 'cost', 'spaces', 'workspace', 'git', 'terminal', 'settings', 'credentials', 'mcp']
const B_TILES = ['search', 'music', 'todo', 'memory']
const B_PAGES = ['pet', 'agents', 'search', 'notes']

beforeEach(() => {
  useStageStore.setState({ ...initialStageState, locale: 'zh' })
  act(() => useSettingsNav.setState({ page: DEFAULT_SETTINGS_PAGE }))
})

afterEach(() => {
  cleanup()
  settleBackendContracts('all')
})

describe('判据', () => {
  it('落定之前与旧后端都是「全有」;requires 缺席恒有;新后端只认它答的那几份', () => {
    expect(useBackendCapabilities.getState().contracts).toBe('all')
    expect(backendHas('search')).toBe(true)
    expect(backendHas(LEGACY_RPC)).toBe(true)
    settleBackendContracts(NEXT_CONTRACTS)
    expect(backendHas('session')).toBe(true)
    expect(backendHas('search')).toBe(false)
    expect(backendHas(LEGACY_RPC)).toBe(false)
    expect(backendHas(undefined)).toBe(true)
    expect(hasContractIn(new Set(), undefined)).toBe(true)
    expect(hasContractIn(new Set(), 'session')).toBe(false)
  })

  it('组件侧那只判据:清单不换它就不换,换了跟着换', () => {
    const { result, rerender } = renderHook(() => useBackendHas())
    const first = result.current
    rerender()
    expect(result.current).toBe(first)
    act(() => settleBackendContracts(NEXT_CONTRACTS))
    expect(result.current).not.toBe(first)
    expect(result.current('search')).toBe(false)
  })
})

describe('新后端下 B 组不画、不响', () => {
  it('Dock 上一块 B 组的瓦都不在,别的瓦照旧在;旧后端下全在', () => {
    const { unmount } = render(<AppShell />)
    for (const id of B_TILES) expect(screen.queryByTestId(`dock-tile-${id}`)).toBeTruthy()
    unmount()
    act(() => settleBackendContracts(NEXT_CONTRACTS))
    render(<AppShell />)
    for (const id of B_TILES) expect(screen.queryByTestId(`dock-tile-${id}`)).toBeNull()
    for (const id of ['files', 'diff', 'terminal', 'browser', 'sessions', 'notifications', 'workspace', 'settings', 'apps']) {
      expect(screen.queryByTestId(`dock-tile-${id}`)).toBeTruthy()
    }
  })

  it('「所有应用」里不列它们;召唤它们(快捷键 / AI 的 toggle)是一个不响的键', () => {
    act(() => settleBackendContracts(NEXT_CONTRACTS))
    render(<AppsPanel />)
    for (const id of B_TILES) expect(screen.queryByTestId(`apps-row-${id}`)).toBeNull()
    expect(screen.queryByTestId('apps-row-sessions')).toBeTruthy()
    expect(STAGE_ITEMS.filter((item) => !itemAvailable(item.id)).map((item) => item.id).sort()).toEqual([...B_TILES].sort())
    const before = useStageStore.getState().placements
    summonStageItem('search')
    expect(useStageStore.getState().placements).toBe(before)
    // 反证:旧后端下同一下召唤真的把它摆出来。
    act(() => settleBackendContracts('all'))
    summonStageItem('search')
    expect(useStageStore.getState().placements).not.toBe(before)
  })

  it('设置页导航里不列宠物 / Agent / 检索 / 笔记;记着的当前页是其中一页时落回缺省页', () => {
    act(() => settleBackendContracts(NEXT_CONTRACTS))
    act(() => useSettingsNav.setState({ page: 'pet' }))
    render(<SettingsMock />)
    for (const id of B_PAGES) expect(screen.queryByTestId(`settings-nav-${id}`)).toBeNull()
    for (const page of SETTINGS_PAGES.filter((one) => !B_PAGES.includes(one.id))) {
      expect(screen.queryByTestId(`settings-nav-${page.id}`)).toBeTruthy()
    }
    expect(screen.getByTestId(`settings-page-${DEFAULT_SETTINGS_PAGE}`)).toBeTruthy()
    // 记忆本身不改:换回旧后端那一页还在。
    expect(useSettingsNav.getState().page).toBe('pet')
  })

  it('输入框顶条表:ACP 那一条自述要 acp 契约(新后端下不出现),执行状态那一条什么都不要', () => {
    const requires = Object.fromEntries(COMPOSER_STRIPS.map((strip) => [strip.id, strip.requires]))
    expect(requires).toEqual({ status: undefined, agent: 'acp' })
  })
})
