import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { COPY_FEEDBACK_MS } from '../../components/motion'
import type { RequestPreviewRead } from '../../data/session-context'
import { t } from '../../i18n'
import { SessionContextFullText, SessionContextFullTextActions, requestPreviewFileName } from './SessionContextFullText'

const clipboard = vi.hoisted(() => ({ copy: vi.fn<(text: string) => Promise<boolean>>(async () => true) }))
vi.mock('../../services/clipboard', () => ({ copyText: (text: string) => clipboard.copy(text) }))

const download = vi.hoisted(() => ({ save: vi.fn<(filename: string, text: string, type: string) => boolean>(() => true) }))
vi.mock('../../services/download', () => ({ downloadTextFile: (filename: string, text: string, type: string) => download.save(filename, text, type) }))

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  clipboard.copy.mockReset()
  clipboard.copy.mockImplementation(async () => true)
  download.save.mockReset()
  download.save.mockImplementation(() => true)
})

const READY: RequestPreviewRead = { phase: 'ready', text: '模型 fake / fake-1\n\n══ system ══\n\n你是写代码的助手。\n', error: undefined }

describe('全文视图', () => {
  it('第一次还没读到写「正在读…」,读不到写后端原话,读到了把整份原样放在一块里', () => {
    const view = render(<SessionContextFullText read={{ phase: 'initial', text: undefined, error: undefined }} t={t} />)
    expect(screen.getByTestId('session-context-full-state').textContent).toBe(t('sessionContext.loading'))
    view.rerender(<SessionContextFullText read={{ phase: 'error', text: undefined, error: '没有这个会话' }} t={t} />)
    expect(screen.getByTestId('session-context-full-state').textContent).toBe(t('sessionContext.failed', { reason: '没有这个会话' }))
    view.rerender(<SessionContextFullText read={READY} t={t} />)
    expect(screen.getByTestId('session-context-full-text').textContent).toBe(READY.text)
    expect(screen.queryByTestId('session-context-full-state')).toBeNull()
  })
})

describe('全文的复制与导出', () => {
  it('还没读到时两颗按钮都不能点', () => {
    render(<SessionContextFullTextActions sessionId="s1" read={{ phase: 'initial', text: undefined, error: undefined }} t={t} />)
    expect((screen.getByTestId('session-context-full-copy') as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByTestId('session-context-full-export') as HTMLButtonElement).disabled).toBe(true)
  })

  it('复制整份;钮上换「已复制」,过一会儿复原;没复制成就写「没能复制」', async () => {
    vi.useFakeTimers()
    render(<SessionContextFullTextActions sessionId="s1" read={READY} t={t} />)
    const copy = screen.getByTestId('session-context-full-copy')
    expect(copy.textContent).toBe(t('chat.copy'))
    await act(async () => {
      fireEvent.click(copy)
    })
    expect(clipboard.copy).toHaveBeenCalledWith(READY.text)
    expect(copy.textContent).toBe(t('common.copied'))
    await act(async () => {
      vi.advanceTimersByTime(COPY_FEEDBACK_MS)
    })
    expect(copy.textContent).toBe(t('chat.copy'))
    clipboard.copy.mockImplementation(async () => false)
    await act(async () => {
      fireEvent.click(copy)
    })
    expect(copy.textContent).toBe(t('common.copyFailed'))
  })

  it('导出把整份存成一个文本文件,文件名带会话 id;没导出成就在钮上写「没能导出」', async () => {
    render(<SessionContextFullTextActions sessionId="s1" read={READY} t={t} />)
    const exportButton = screen.getByTestId('session-context-full-export')
    await act(async () => {
      fireEvent.click(exportButton)
    })
    expect(download.save).toHaveBeenCalledWith('onething-request-s1.txt', READY.text, 'text/plain')
    expect(requestPreviewFileName('s1')).toBe('onething-request-s1.txt')
    expect(exportButton.textContent).toBe(t('sessionContext.export'))
    download.save.mockImplementation(() => false)
    await act(async () => {
      fireEvent.click(exportButton)
    })
    expect(exportButton.textContent).toBe(t('sessionContext.exportFailed'))
  })
})
