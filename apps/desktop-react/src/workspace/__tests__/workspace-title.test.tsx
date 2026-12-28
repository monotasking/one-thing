import { beforeEach, describe, expect, it } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { configureSpacesPort } from '../../data/spaces-port'
import { WorkspaceTitle } from '../components/WorkspaceTitle'
import { useWorkspaceStore } from '../store'
import { DEFAULT_SPACE_ID } from '../types'

beforeEach(() => {
  useWorkspaceStore.getState().reset()
  configureSpacesPort({
    ready: async () => undefined,
    list: async () => ({
      success: true,
      spaces: [
        { id: DEFAULT_SPACE_ID, name: '默认', createdAt: 0 },
        { id: 'ws-work', name: '工作', createdAt: 100 },
      ],
    }),
    create: async () => ({ success: false, error: 'not stubbed' }),
    update: async () => ({ success: true }),
    remove: async () => ({ success: true, removed: true }),
  })
})

describe('左栏顶部的工作区名字', () => {
  it('写着当前工作区的名字,切换后跟着换', async () => {
    await useWorkspaceStore.getState().load()
    render(<WorkspaceTitle />)
    expect(screen.getByTestId('workspace-title').textContent).toBe('默认')
    act(() => useWorkspaceStore.getState().switchTo('ws-work'))
    expect(screen.getByTestId('workspace-title').textContent).toBe('工作')
  })
})
