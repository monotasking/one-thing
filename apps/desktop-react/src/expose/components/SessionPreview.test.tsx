import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EXIT_MS_BY_TIER, currentMotionTier } from '../../components/motion'
import type { SessionPresence } from '../../data/session-status'
import type { SidebarCard } from '../../data/sessions-sidebar'
import { t } from '../../i18n'
import { SessionPreview } from './SessionPreview'

const host = vi.hoisted(() => ({
  canRun: true,
  open: vi.fn(async () => ({ ok: true }) as { ok: true } | { ok: false; reason: 'failed'; error: string }),
  notify: vi.fn(),
  copy: vi.fn(async () => true),
  announce: vi.fn(),
  chat: { status: 'ready', messages: [] as { id: string; role: string; content: string }[] },
  acquire: vi.fn(),
  release: vi.fn(),
  read: vi.fn(),
}))

vi.mock('../../platform/host', () => ({
  canRunClientActions: () => host.canRun,
  openLocalPath: host.open,
}))
vi.mock('../../services/notify', () => ({ notify: host.notify }))
vi.mock('../../services/clipboard', () => ({ copyText: host.copy }))
vi.mock('../../ui/a11y/live-region', () => ({ announce: host.announce }))
vi.mock('../../data/home-dir', () => ({ useHomeDir: () => '/Users/someone' }))
vi.mock('../../data/next/session-folder-next', () => ({
  useSessionFolder: (id: string) => `/store/sessions/${id}`,
}))
vi.mock('../../data/chat-source', () => ({
  chatSources: { acquire: host.acquire, release: host.release },
  useChatSourceOf: (id: string, selector: (state: unknown) => unknown) => {
    host.read(id)
    return selector(host.chat)
  },
}))

const WORKDIR = '/Users/someone/data/code/start-electron'
const SHOWN_WORKDIR = '~/data/code/start-electron'

const card = (over: Partial<SidebarCard> = {}) =>
  ({
    id: 'session-1',
    kind: 'coding',
    spaceId: 'space',
    title: 'Title',
    workdir: WORKDIR,
    parentId: null,
    ordinal: null,
    pinned: false,
    archived: false,
    channel: false,
    createdAt: 0,
    updatedAt: 0,
    ...over,
  }) as SidebarCard

const anchor = { left: 0, right: 100, top: 0, bottom: 20, width: 100, height: 20, x: 0, y: 0, toJSON: () => ({}) } as DOMRect

function show(value: SidebarCard, onParentClick = () => {}, presence: SessionPresence | null = null) {
  return render(
    <div role="button" tabIndex={0} onClick={onParentClick} onKeyDown={onParentClick}>
      <SessionPreview card={value} presence={presence} anchor={anchor} time="19:08" onEnter={() => {}} onLeave={() => {}} />
    </div>,
  )
}

const cardEl = () => within(screen.getByTestId('session-preview'))
const openProject = () => cardEl().getByRole('button', { name: t('sessionPreview.openProject', { name: 'start-electron' }) })

describe('SessionPreview', () => {
  beforeEach(() => {
    host.canRun = true
    host.chat = { status: 'ready', messages: [] }
    for (const mock of [host.open, host.notify, host.copy, host.announce, host.acquire, host.release, host.read]) mock.mockClear()
  })

  describe('头部', () => {
    it('左边是项目名,右边是类型与时间,下面是标题', () => {
      show(card())
      expect(openProject().textContent).toContain('start-electron')
      expect(cardEl().getByText(t('sessionPreview.kindCoding'))).toBeTruthy()
      expect(cardEl().getByText('19:08')).toBeTruthy()
      expect(cardEl().getByText('Title')).toBeTruthy()
    })

    it('在跑时状态占时间的位置', () => {
      show(card(), () => {}, { kind: 'running' })
      expect(cardEl().getByText(t('sessionPreview.stateRunning'))).toBeTruthy()
      expect(cardEl().queryByText('19:08')).toBeNull()
    })

    it('已固定与来自渠道用文字写在类型前面', () => {
      show(card({ pinned: true, channel: true }))
      expect(cardEl().getByText(t('sessionPreview.pinned'))).toBeTruthy()
      expect(cardEl().getByText(t('sessionPreview.channel'))).toBeTruthy()
    })

    it('聊天会话没有项目,左边写类型', () => {
      show(card({ kind: 'chat', workdir: null }))
      expect(cardEl().queryByRole('button', { name: /start-electron/ })).toBeNull()
      expect(cardEl().getByText(t('sessionPreview.kindChat'))).toBeTruthy()
    })
  })

  describe('项目名', () => {
    it('点一下用完整路径打开,卡里写的是家目录缩写', () => {
      show(card())
      expect(openProject().textContent).toContain(SHOWN_WORKDIR)
      fireEvent.click(openProject())
      expect(host.open).toHaveBeenCalledWith(WORKDIR)
    })

    it('打不开时发一条通知', async () => {
      host.open.mockResolvedValueOnce({ ok: false, reason: 'failed', error: 'nope' })
      show(card())
      fireEvent.click(openProject())
      await waitFor(() => expect(host.notify).toHaveBeenCalledTimes(1))
      expect(host.notify.mock.calls[0]?.[0]).toMatchObject({ level: 'error', detail: 'nope' })
    })

    it('点击不会传到后面那一行', () => {
      const onParentClick = vi.fn()
      show(card(), onParentClick)
      fireEvent.click(openProject())
      expect(onParentClick).not.toHaveBeenCalled()
    })

    it('浏览器壳不能打开,项目名不是按钮,完整路径照常有', () => {
      host.canRun = false
      show(card())
      expect(cardEl().queryByRole('button', { name: /start-electron/ })).toBeNull()
      expect(screen.getByTestId('session-preview').textContent).toContain(SHOWN_WORKDIR)
    })
  })

  describe('标题上的动作', () => {
    it('复制标题与复制 ID 各复制各的,按钮上就地换成已复制', async () => {
      show(card())
      fireEvent.click(cardEl().getByRole('button', { name: t('sessionPreview.copyTitle') }))
      expect(host.copy).toHaveBeenLastCalledWith('Title')
      await waitFor(() => expect(cardEl().getByRole('button', { name: t('common.copied') })).toBeTruthy())
      fireEvent.click(cardEl().getByRole('button', { name: t('sessionPreview.copyId') }))
      expect(host.copy).toHaveBeenLastCalledWith('session-1')
      await waitFor(() => expect(host.announce).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(cardEl().getAllByRole('button', { name: t('common.copied') })).toHaveLength(2))
      expect(host.announce).toHaveBeenCalledWith(t('common.copied'))
      expect(host.notify).not.toHaveBeenCalled()
    })

    it('复制失败时按钮上就地说没能复制', async () => {
      host.copy.mockResolvedValueOnce(false)
      show(card())
      fireEvent.click(cardEl().getByRole('button', { name: t('sessionPreview.copyId') }))
      await waitFor(() => expect(cardEl().getByRole('button', { name: t('common.copyFailed') })).toBeTruthy())
      expect(host.notify).not.toHaveBeenCalled()
    })

    it('还没起标题时不给复制标题,复制 ID 照旧', () => {
      show(card({ title: null }))
      expect(cardEl().queryByRole('button', { name: t('sessionPreview.copyTitle') })).toBeNull()
      expect(cardEl().getByRole('button', { name: t('sessionPreview.copyId') })).toBeTruthy()
    })

    it('会话文件夹打开的是这条会话自己的目录', () => {
      show(card())
      fireEvent.click(cardEl().getByRole('button', { name: t('sessionPreview.openFolder') }))
      expect(host.open).toHaveBeenCalledWith('/store/sessions/session-1')
    })

    it('按钮的点击不会传到后面那一行', async () => {
      const onParentClick = vi.fn()
      show(card(), onParentClick)
      fireEvent.click(cardEl().getByRole('button', { name: t('sessionPreview.copyId') }))
      fireEvent.click(cardEl().getByRole('button', { name: t('sessionPreview.openFolder') }))
      await waitFor(() => expect(host.announce).toHaveBeenCalled())
      expect(onParentClick).not.toHaveBeenCalled()
    })

    it('浏览器壳不画会话文件夹,复制照旧', () => {
      host.canRun = false
      show(card())
      expect(cardEl().queryByRole('button', { name: t('sessionPreview.openFolder') })).toBeNull()
      expect(cardEl().getByRole('button', { name: t('sessionPreview.copyId') })).toBeTruthy()
    })
  })

  describe('最后一轮', () => {
    it('写出最后一句与它的回复', () => {
      host.chat.messages = [
        { id: 'u', role: 'user', content: '把排版改成拖动' },
        { id: 'a', role: 'assistant', content: '**改好了**' },
      ]
      show(card())
      expect(cardEl().getByText(t('sessionPreview.you', { text: '把排版改成拖动' }))).toBeTruthy()
      expect(cardEl().getByText('改好了')).toBeTruthy()
    })

    it('没有消息时没有这一块', () => {
      const { container } = show(card())
      expect(container.ownerDocument.querySelector('[class*="exchange"]')).toBeNull()
    })

    it('有消息但还在加载时先留出位置', () => {
      host.chat.status = 'loading'
      show(card({ lastUserMessageAt: 1 }))
      expect(document.querySelector('[class*="exchange"]')?.hasAttribute('data-waiting')).toBe(true)
    })

    it('从没发过消息的会话不留位置', () => {
      host.chat.status = 'loading'
      show(card({ lastUserMessageAt: null }))
      expect(document.querySelector('[class*="exchange"]')).toBeNull()
    })

    it('加载失败时不留位置', () => {
      host.chat.status = 'error'
      show(card({ lastUserMessageAt: 1 }))
      expect(document.querySelector('[class*="exchange"]')).toBeNull()
    })
  })

  describe('取数', () => {
    it('没悬停的行不碰会话数据', () => {
      render(<SessionPreview card={card()} presence={null} anchor={null} time="19:08" onEnter={() => {}} onLeave={() => {}} />)
      expect(host.read).not.toHaveBeenCalled()
      expect(host.acquire).not.toHaveBeenCalled()
    })

    it('卡片在时持有那台数据机器,收起后归还', () => {
      vi.useFakeTimers()
      try {
        const props = { card: card(), presence: null, time: '19:08', onEnter: () => {}, onLeave: () => {} }
        const { rerender } = render(<SessionPreview {...props} anchor={anchor} />)
        expect(host.acquire).toHaveBeenCalledWith('session-1')
        expect(host.release).not.toHaveBeenCalled()
        rerender(<SessionPreview {...props} anchor={null} />)
        act(() => {
          vi.advanceTimersByTime(EXIT_MS_BY_TIER[currentMotionTier()])
        })
        expect(host.release).toHaveBeenCalledWith('session-1')
      } finally {
        vi.useRealTimers()
      }
    })
  })

  describe('样式约定', () => {
    const css = readFileSync(resolve(__dirname, 'SessionPreview.module.css'), 'utf8')

    it('标题与完整路径最多两行,回复最多三行,用户那句一行', () => {
      expect(css).toMatch(/\.title \{[^}]*-webkit-line-clamp:\s*2/)
      expect(css).toMatch(/\.crumbPath \{[^}]*-webkit-line-clamp:\s*2/)
      expect(css).toMatch(/\.reply \{[^}]*-webkit-line-clamp:\s*3/)
      expect(css).toMatch(/\.you \{[^}]*white-space:\s*nowrap/)
    })

    it('标题上的动作平时看不见也点不到,指到标题或键盘走到时才出现', () => {
      expect(css).toMatch(/\.titleActions \{[^}]*opacity:\s*0[^}]*pointer-events:\s*none/)
      expect(css).toMatch(/\.titleRow:hover \.titleActions,\s*\.titleActions:has\(:focus-visible\) \{[^}]*opacity:\s*1/)
    })

    it('完整路径盖在头部上面,不撑高卡片', () => {
      expect(css).toMatch(/\.crumbFull \{[^}]*position:\s*absolute/)
    })
  })

  describe('定位与进退场', () => {
    it('放不下时翻到行的左边,从靠行那一侧长出来', () => {
      const narrow = { ...anchor, left: 920, right: window.innerWidth, top: 40, bottom: 60 } as DOMRect
      render(<SessionPreview card={card()} presence={null} anchor={narrow} time="19:08" onEnter={() => {}} onLeave={() => {}} />)
      expect(screen.getByTestId('session-preview').style.transformOrigin.startsWith('right')).toBe(true)
    })

    it('收起时先播退场,放完才卸载', () => {
      vi.useFakeTimers()
      try {
        const props = { card: card(), presence: null, time: '19:08', onEnter: () => {}, onLeave: () => {} }
        const { rerender } = render(<SessionPreview {...props} anchor={anchor} />)
        expect(screen.getByTestId('session-preview').hasAttribute('data-closing')).toBe(false)
        rerender(<SessionPreview {...props} anchor={null} />)
        expect(screen.getByTestId('session-preview').hasAttribute('data-closing')).toBe(true)
        act(() => {
          vi.advanceTimersByTime(EXIT_MS_BY_TIER[currentMotionTier()])
        })
        expect(screen.queryByTestId('session-preview')).toBeNull()
      } finally {
        vi.useRealTimers()
      }
    })

    it('退场途中再次悬停,卡片留下', () => {
      vi.useFakeTimers()
      try {
        const props = { card: card(), presence: null, time: '19:08', onEnter: () => {}, onLeave: () => {} }
        const { rerender } = render(<SessionPreview {...props} anchor={anchor} />)
        rerender(<SessionPreview {...props} anchor={null} />)
        rerender(<SessionPreview {...props} anchor={anchor} />)
        act(() => {
          vi.advanceTimersByTime(EXIT_MS_BY_TIER[currentMotionTier()] + 1)
        })
        expect(screen.getByTestId('session-preview').hasAttribute('data-closing')).toBe(false)
      } finally {
        vi.useRealTimers()
      }
    })
  })
})
