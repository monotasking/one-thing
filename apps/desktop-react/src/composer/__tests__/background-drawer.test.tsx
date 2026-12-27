import { afterEach, describe, expect, it } from 'vitest'
import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { BackgroundList } from '../strips/background'
import { createMutation } from '../../data/kernel'
import { composerStoreFor, resetComposerStore } from '../store'
import { stripDrawer } from '../types'
import type { BackgroundCommandRow, BackgroundCommandsSlot } from '../../data/background-commands'

const row = (number: number, extra: Partial<BackgroundCommandRow> = {}): BackgroundCommandRow => ({
  number,
  command: `npm run dev -- --port ${3000 + number}`,
  outputFile: `/tmp/${number}.log`,
  startedAt: 0,
  running: true,
  exitCode: null,
  signal: null,
  endedAt: null,
  ...extra,
})

const SESSION = 's-1'

function Harness({ initialRows }: { initialRows: readonly BackgroundCommandRow[] }) {
  const [rows, setRows] = useState(initialRows)
  const slot: BackgroundCommandsSlot = {
    useCommands: () => rows,
    stop: createMutation('test.stop', { run: async () => {} }),
    clearExited: createMutation('test.clear', {
      optimistic: () => {
        setRows((rs) => rs.filter((r) => r.running))
      },
      run: async () => {},
    }),
  }
  return <BackgroundList slot={slot} sessionId={SESSION} />
}

function drawerKind() {
  return composerStoreFor(SESSION).getState().drawerKind
}

describe('后台命令面板:Clear exited 之后不留空白页', () => {
  afterEach(() => resetComposerStore())

  it('清完全部 exited(没有在跑的):抽屉自己收起来,空壳也不渲染', async () => {
    composerStoreFor(SESSION).setState({ drawerKind: stripDrawer('background') })
    render(<Harness initialRows={[row(1, { running: false, exitCode: 0 }), row(2, { running: false, exitCode: 1 })]} />)
    expect(screen.getByTestId('background-drawer')).toBeTruthy()

    fireEvent.click(screen.getByTestId('background-clear'))
    await Promise.resolve()

    expect(drawerKind()).toBeNull()
    expect(screen.queryByTestId('background-drawer')).toBeNull()
  })

  it('清了 exited 但还有在跑的:抽屉留着,不关', async () => {
    composerStoreFor(SESSION).setState({ drawerKind: stripDrawer('background') })
    render(<Harness initialRows={[row(1), row(2, { running: false, exitCode: 0 })]} />)

    fireEvent.click(screen.getByTestId('background-clear'))
    await Promise.resolve()

    expect(drawerKind()).toBe(stripDrawer('background'))
    expect(screen.getByTestId('background-drawer')).toBeTruthy()
  })

  it('初次打开数据还没回来(空表):不自动关,等人拉回来', async () => {
    composerStoreFor(SESSION).setState({ drawerKind: stripDrawer('background') })
    render(<Harness initialRows={[]} />)
    await Promise.resolve()

    expect(drawerKind()).toBe(stripDrawer('background'))
  })
})
