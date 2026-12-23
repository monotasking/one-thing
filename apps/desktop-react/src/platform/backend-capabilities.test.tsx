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
 * 输入框顶条表与召唤一块瓦那一下都读它 —— 实现还走旧接口的(自述 `LEGACY_RPC`:B 组,以及浏览器等几页)在新后端下
 * 不画、不响;已接上新后端的(会话总览说 `session`,终端说 `terminal`,改动说 `git`,目录说 `workspace`,工作区说 `spaces`)照旧画;
 * 只有新后端才有的(任务 `job`,自述 `nextOnly`)旧后端下不画。
 */

/** 今天的新后端(假服务商那一档)挂着的契约里与壳有关的那几份 —— 有 `git` / `workspace` / `mcp` 也不等于壳里那几块已经会说它们。 */
const NEXT_CONTRACTS = ['backend', 'session', 'models', 'cost', 'spaces', 'workspace', 'git', 'terminal', 'settings', 'credentials', 'mcp', 'extensions', 'proxy', 'job']
/** 实现还走旧接口的瓦与页(新后端下不画)。 */
const LEGACY_TILES = ['search', 'music', 'todo', 'memory', 'browser']
/** 已接上新后端的(说真契约)与壳本地的(什么都不要)。 */
const WIRED_TILES = ['sessions', 'terminal', 'diff', 'files', 'workspace']
/** 只有新后端才有的瓦(`nextOnly`):旧后端下不画,新后端下看它要的那份契约。 */
const NEXT_ONLY_TILES = ['tasks', 'board', 'git']
const KEPT_TILES = [...WIRED_TILES, 'notifications', 'settings', 'apps']
const LEGACY_PAGES = ['pet', 'agents', 'search', 'notes', 'browser']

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
  it('Dock 上实现还走旧接口的瓦一块都不在(新后端挂着同名契约也不画),已接上的与壳本地的照旧在;旧后端下全在', () => {
    const { unmount } = render(<AppShell />)
    for (const id of [...LEGACY_TILES, ...KEPT_TILES]) expect(screen.queryByTestId(`dock-tile-${id}`)).toBeTruthy()
    for (const id of NEXT_ONLY_TILES) expect(screen.queryByTestId(`dock-tile-${id}`)).toBeNull()
    unmount()
    act(() => settleBackendContracts(NEXT_CONTRACTS))
    render(<AppShell />)
    for (const id of LEGACY_TILES) expect(screen.queryByTestId(`dock-tile-${id}`)).toBeNull()
    for (const id of [...KEPT_TILES, ...NEXT_ONLY_TILES]) expect(screen.queryByTestId(`dock-tile-${id}`)).toBeTruthy()
  })

  it('「所有应用」里不列它们;召唤它们(快捷键 / AI 的 toggle)是一个不响的键', () => {
    act(() => settleBackendContracts(NEXT_CONTRACTS))
    render(<AppsPanel />)
    for (const id of LEGACY_TILES) expect(screen.queryByTestId(`apps-row-${id}`)).toBeNull()
    expect(screen.queryByTestId('apps-row-sessions')).toBeTruthy()
    expect(STAGE_ITEMS.filter((item) => !itemAvailable(item.id)).map((item) => item.id).sort()).toEqual([...LEGACY_TILES].sort())
    const before = useStageStore.getState().placements
    summonStageItem('search')
    expect(useStageStore.getState().placements).toBe(before)
    // 反证:旧后端下同一下召唤真的把它摆出来。
    act(() => settleBackendContracts('all'))
    summonStageItem('search')
    expect(useStageStore.getState().placements).not.toBe(before)
  })

  it('设置页导航里不列实现还走旧接口的页;记着的当前页是其中一页时落回缺省页', () => {
    act(() => settleBackendContracts(NEXT_CONTRACTS))
    act(() => useSettingsNav.setState({ page: 'pet' }))
    render(<SettingsMock />)
    for (const id of LEGACY_PAGES) expect(screen.queryByTestId(`settings-nav-${id}`)).toBeNull()
    for (const page of SETTINGS_PAGES.filter((one) => !LEGACY_PAGES.includes(one.id))) {
      expect(screen.queryByTestId(`settings-nav-${page.id}`)).toBeTruthy()
    }
    expect(screen.getByTestId(`settings-page-${DEFAULT_SETTINGS_PAGE}`)).toBeTruthy()
    // 记忆本身不改:换回旧后端那一页还在。
    expect(useSettingsNav.getState().page).toBe('pet')
  })

  it('只有新后端才有的页(`nextOnly`:扩展)旧后端下不列;新后端下照旧看它要的那份契约(S4-c)', () => {
    expect(SETTINGS_PAGES.filter((page) => page.nextOnly).map((page) => page.id)).toEqual(['extensions', 'usage'])
    expect(hasContractIn('all', 'extensions', true)).toBe(false)
    expect(hasContractIn('all', 'extensions')).toBe(true)
    expect(hasContractIn(new Set(['extensions']), 'extensions', true)).toBe(true)
    expect(hasContractIn(new Set(['session']), 'extensions', true)).toBe(false)
    const { unmount } = render(<SettingsMock />)
    expect(screen.queryByTestId('settings-nav-extensions')).toBeNull()
    expect(screen.queryByTestId('settings-nav-connectors')).toBeTruthy()
    unmount()
    act(() => settleBackendContracts(NEXT_CONTRACTS))
    const second = render(<SettingsMock />)
    expect(screen.queryByTestId('settings-nav-extensions')).toBeTruthy()
    second.unmount()
    act(() => settleBackendContracts(NEXT_CONTRACTS.filter((id) => id !== 'extensions')))
    render(<SettingsMock />)
    expect(screen.queryByTestId('settings-nav-extensions')).toBeNull()
  })

  it('输入框顶条表:ACP 那一条走旧接口(新后端下不出现),执行状态那一条什么都不要,后台命令那一条要 task(12-18 起读进程表)', () => {
    const requires = Object.fromEntries(COMPOSER_STRIPS.map((strip) => [strip.id, strip.requires]))
    expect(requires).toEqual({ status: undefined, agent: LEGACY_RPC, background: 'task' })
  })

  it('三张表上自述真契约的只有已接上新后端的那几行(会话总览 session、终端 terminal、改动与提交历史 git、目录 workspace、后台命令 task),别的不是 LEGACY_RPC 就是什么都不要', () => {
    const real = (requires: string | undefined) => requires !== undefined && requires !== LEGACY_RPC
    expect(Object.fromEntries(STAGE_ITEMS.filter((item) => real(item.requires)).map((item) => [item.id, item.requires]))).toEqual({
      files: 'workspace',
      sessions: 'session',
      board: 'session',
      tasks: 'job',
      terminal: 'terminal',
      diff: 'git',
      git: 'git',
      workspace: 'spaces',
    })
    expect(Object.fromEntries(SETTINGS_PAGES.filter((page) => real(page.requires)).map((page) => [page.id, page.requires]))).toEqual({
      models: 'models',
      extensions: 'extensions',
      connectors: 'mcp',
      network: 'proxy',
      permissions: 'settings',
      usage: 'cost',
      workspace: 'credentials',
    })
    expect(COMPOSER_STRIPS.filter((strip) => real(strip.requires)).map((strip) => strip.id)).toEqual(['background'])
  })

  it('反证:已接上的瓦认的是它说的那份契约 —— 新后端没挂 session / terminal / git / workspace / spaces 时它们也不画', () => {
    act(() => settleBackendContracts(NEXT_CONTRACTS.filter((id) => !['session', 'terminal', 'git', 'workspace', 'spaces'].includes(id))))
    render(<AppShell />)
    for (const id of WIRED_TILES) expect(screen.queryByTestId(`dock-tile-${id}`)).toBeNull()
    for (const id of KEPT_TILES.filter((one) => !WIRED_TILES.includes(one))) expect(screen.queryByTestId(`dock-tile-${id}`)).toBeTruthy()
  })
})
