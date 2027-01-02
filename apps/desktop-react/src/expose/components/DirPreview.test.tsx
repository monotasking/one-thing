import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ResourceReadView } from '@shared/ipc/resources'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetChangesSource } from '../../data/changes-source'
import { configureGitPort, type GitPort } from '../../data/git-port'
import { configureHomeDirPort } from '../../data/home-dir'
import { t } from '../../i18n'
import { DirPreview } from './DirPreview'

const host = vi.hoisted(() => ({ clientActions: true, openLocalPath: vi.fn(async (_path: string) => ({ ok: true as const })) }))

vi.mock('../../platform/host', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/host')>()),
  canRunClientActions: () => host.clientActions,
  openLocalPath: host.openLocalPath,
}))

const DIR = '/Users/me/code/app'
const RECENT = { title: '排版设置改成拖动', pending: false, time: '19:08' }

let status: () => ResourceReadView
let statusReads: number

function installGit(): void {
  statusReads = 0
  const port: GitPort = {
    ready: async () => undefined,
    read: async () => {
      statusReads += 1
      return status()
    },
  }
  configureGitPort(port)
}

const ok = (value: unknown): ResourceReadView => ({ kind: 'ok', value }) as ResourceReadView

const repo = (files: number) =>
  ok({
    repo: true,
    root: DIR,
    branch: 'shadcn-parity',
    head: 'abc1234',
    files: Array.from({ length: files }, (_, i) => ({ path: `f${i}.ts`, status: 'modified', staged: false, unstaged: true })),
  })

function show(recent: typeof RECENT | null = RECENT) {
  return render(<DirPreview dir={DIR} recent={recent} anchor={new DOMRect(0, 100, 240, 28)} onEnter={() => {}} onLeave={() => {}} />)
}

beforeEach(() => {
  resetChangesSource()
  installGit()
  status = () => repo(5)
  host.clientActions = true
  host.openLocalPath.mockClear()
  configureHomeDirPort({ get: async () => '/Users/me' })
})

afterEach(() => {
  cleanup()
  resetChangesSource()
  configureGitPort(undefined)
  configureHomeDirPort(undefined)
})

describe('DirPreview:目录组头的悬停预览卡', () => {
  it('没浮出来时什么都不画,也不问 git', () => {
    render(<DirPreview dir={DIR} recent={RECENT} anchor={null} onEnter={() => {}} onLeave={() => {}} />)
    expect(screen.queryByTestId('dir-preview')).toBeNull()
    expect(statusReads).toBe(0)
  })

  it('有分支的目录:目录名、缩成 ~ 的完整路径、分支名与改动数、最近一条会话的标题与时间,外加打开按钮', async () => {
    show()
    const card = screen.getByTestId('dir-preview')
    expect(card.getAttribute('aria-label')).toBe('app')
    expect(card.textContent).toContain('app')
    await waitFor(() => expect(screen.getByTestId('dir-preview-path').textContent).toBe('~/code/app'))
    await waitFor(() => expect(screen.getByTestId('dir-preview-branch').textContent).toBe(`shadcn-parity${t('dirPreview.changes', { count: 5 })}`))
    expect(screen.getByTestId('dir-preview-recent').textContent).toBe('排版设置改成拖动19:08')
    fireEvent.click(screen.getByTestId('dir-preview-open'))
    expect(host.openLocalPath).toHaveBeenCalledWith(DIR)
  })

  it('改动数按单复数与零说人话', async () => {
    status = () => repo(0)
    show()
    await waitFor(() => expect(screen.getByTestId('dir-preview-branch').textContent).toBe(`shadcn-parity${t('dirPreview.noChanges')}`))
    cleanup()
    resetChangesSource()
    status = () => repo(1)
    show()
    await waitFor(() => expect(screen.getByTestId('dir-preview-branch').textContent).toBe(`shadcn-parity${t('dirPreview.changesOne')}`))
  })

  it('空目录组:不画分支与最近会话两行,也不问 git', async () => {
    show(null)
    expect(screen.getByTestId('dir-preview')).toBeTruthy()
    expect(screen.queryByTestId('dir-preview-branch')).toBeNull()
    expect(screen.queryByTestId('dir-preview-recent')).toBeNull()
    await waitFor(() => expect(screen.getByTestId('dir-preview-path').textContent).toBe('~/code/app'))
    expect(statusReads).toBe(0)
  })

  it('不是 git 仓库:不画分支那一行,最近会话照画', async () => {
    status = () => ok({ repo: false })
    show()
    await waitFor(() => expect(statusReads).toBe(1))
    await waitFor(() => expect(screen.queryByTestId('dir-preview-branch')).toBeNull())
    expect(document.querySelector('[data-pending]')).toBeNull()
    expect(screen.getByTestId('dir-preview-recent')).toBeTruthy()
  })

  it('查询失败:不画分支那一行', async () => {
    status = () => ({ kind: 'error', message: 'boom' }) as unknown as ResourceReadView
    show()
    await waitFor(() => expect(statusReads).toBe(1))
    await waitFor(() => expect(document.querySelector('[data-pending]')).toBeNull())
    expect(screen.queryByTestId('dir-preview-branch')).toBeNull()
    expect(screen.getByTestId('dir-preview-recent')).toBeTruthy()
  })

  it('指针走了:卡先标成正在退场(没有桥、不接指针),退场时长过了才卸下', async () => {
    const props = { dir: DIR, recent: RECENT, onEnter: () => {}, onLeave: () => {} }
    const { rerender } = render(<DirPreview {...props} anchor={new DOMRect(0, 100, 240, 28)} />)
    const card = screen.getByTestId('dir-preview')
    expect(card.hasAttribute('data-closing')).toBe(false)
    expect(document.querySelectorAll('[aria-hidden="true"][style*="width"]').length).toBe(1)
    rerender(<DirPreview {...props} anchor={null} />)
    expect(screen.getByTestId('dir-preview')).toBe(card)
    expect(card.hasAttribute('data-closing')).toBe(true)
    expect(document.querySelectorAll('[aria-hidden="true"][style*="width"]').length).toBe(0)
    await waitFor(() => expect(screen.queryByTestId('dir-preview')).toBeNull())
  })

  it('浏览器壳打不开本机目录:不画打开按钮,别的照画', async () => {
    host.clientActions = false
    show()
    await waitFor(() => expect(screen.getByTestId('dir-preview-branch')).toBeTruthy())
    expect(screen.queryByTestId('dir-preview-open')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
