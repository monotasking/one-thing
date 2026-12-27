import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import '../kinds'
import '../terminal-launcher'
import { configureTerminalPort } from '../../data/terminal-port'
import type { TerminalPort } from '../../data/terminal-port'
import { contentKindOf } from '../../workbench/kinds'
import { CENTER_REGION, edgeRegion } from '../../workbench/regions'
import { useWorkbenchStore } from '../../workbench/store'
import { makeLeaf, refIdsOf } from '../../workbench/tree'
import { seatInLeaf } from '../../workbench/new-tab'
import { useStageStore } from '../../stage/store'
import { stageLauncherOf } from '../../stage/launchers'
import { shelfPickerRef } from '../kinds/shelf-picker-ref'
import { sessionRefOf } from '../session-ref'
import { terminalRef } from '../terminal/terminal-ref'

const RIGHT = edgeRegion('right')
const BOTTOM = edgeRegion('bottom')
const idsAt = (region: string) => {
  const tree = useWorkbenchStore.getState().regions[region as typeof RIGHT]
  return tree ? refIdsOf(tree) : []
}
const LOADING = { timeout: 10_000 }

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
  configureTerminalPort({
    ready: async () => {},
    list: async () => [{ id: 'old', title: '旧的', cwd: '/w', exited: false }],
    create: async () => ({ success: true, terminal: { id: 'fresh', title: 'zsh', cwd: '/w', exited: false } }),
  } as unknown as TerminalPort)
  useWorkbenchStore.getState().reset()
  useWorkbenchStore.setState({
    regions: {
      [CENTER_REGION]: makeLeaf('C', [sessionRefOf('a')]),
      [RIGHT]: makeLeaf('R', [shelfPickerRef('right')]),
      [BOTTOM]: makeLeaf('B', [terminalRef('old')]),
    },
  })
})

afterEach(() => configureTerminalPort(undefined))

describe('从哪条架子点,就开在哪条架子', () => {
  it('「已打开的终端」里的新建', async () => {
    function Host() {
      const Menu = stageLauncherOf('terminal')!.MenuRows!
      return <Menu onDone={() => {}} leafId="R" />
    }
    render(<Host />)
    fireEvent.click(screen.getByText('新建终端'))
    await waitFor(() => expect(idsAt(RIGHT)).toContain('terminal:fresh'), LOADING)
    expect(idsAt(BOTTOM)).toEqual(['terminal:old'])
  }, 15_000)

  it('空架子的选择页开的是新终端,不去抢下面那个,自己随后让位', async () => {
    render(<>{contentKindOf('shelf-picker')!.render(shelfPickerRef('right'), { visible: true } as never)}</>)
    fireEvent.click(screen.getByTestId('apps-row-terminal'))
    await waitFor(() => expect(idsAt(RIGHT)).toEqual(['terminal:fresh']), LOADING)
    expect(idsAt(BOTTOM)).toEqual(['terminal:old'])
  }, 15_000)

  it('创建途中那一片叶没了,仍落回同一条架子', () => {
    const seat = seatInLeaf('R')
    useWorkbenchStore.getState().closeRef(shelfPickerRef('right'))
    expect(idsAt(RIGHT)).toEqual([])
    act(() => seat(terminalRef('late')))
    expect(idsAt(RIGHT)).toEqual(['terminal:late'])
  })
})
