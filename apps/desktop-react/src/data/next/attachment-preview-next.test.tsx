import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UserFiles, UserImages } from '../../content/user-attachments'
import { t } from '../../i18n'
import { settleBackendKind } from '../../platform/backend-kind'
import { useStageStore } from '../../stage/store'
import type { MessageAttachmentMetadata } from '../message-attachments'
import { configureAttachmentPreviewApi, readAttachmentPreview } from './attachment-preview-next'

/**
 * 新后端气泡里附件的预览(S4-b 笔 9):落了账的附件按 `slot` 问 `workspace.attachment`,图答字节;发送后改过、文件不在了
 * 两种标记画在图格底边与文件 chip 后面;同一件只问一次。
 */

vi.mock('../../content/viewer/open-target', () => ({ openFileInCurrentTarget: vi.fn() }))

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1ZkAAAAASUVORK5CYII='

type Answer = Record<string, unknown> | { throw: unknown }

function fakeWorkspace(answers: Record<string, Answer>) {
  const asked: Array<{ messageId: string; index: number }> = []
  configureAttachmentPreviewApi(async () =>
    ({
      queries: {
        attachment: async (input: { sessionId: string; messageId: string; index: number }) => {
          asked.push({ messageId: input.messageId, index: input.index })
          const answer = answers[`${input.messageId}:${input.index}`]
          if (!answer) throw { code: 'MESSAGE_NOT_FOUND', message: '…' }
          if ('throw' in answer) throw answer.throw
          return answer
        },
      },
    }) as never,
  )
  return asked
}

const image = (messageId: string, index: number): MessageAttachmentMetadata => ({
  id: `${messageId}:attachment:${index}`,
  fileName: 'shot.png',
  filePath: '/Users/me/shot.png',
  mimeType: 'image/png',
  image: { mimeType: 'image/png' },
  slot: { messageId, index },
})

const file = (messageId: string, index: number): MessageAttachmentMetadata => ({
  id: `${messageId}:attachment:${index}`,
  fileName: 'notes.md',
  filePath: '/w/notes.md',
  mimeType: 'text/markdown',
  slot: { messageId, index },
})

describe('readAttachmentPreview', () => {
  afterEach(() => configureAttachmentPreviewApi(undefined))

  it('图答 data URL;改过了带 changed;文件那一种只留标记;文件不在了是 gone;别的错什么都不说', async () => {
    fakeWorkspace({
      'm1:0': { name: 'shot.png', mime: 'image/png', bytes: 3, kind: 'image', text: null, data: PNG, truncated: false, changed: true },
      'm1:1': { name: 'notes.md', mime: 'text/markdown', bytes: 9, kind: 'text', text: '# 正文', data: null, truncated: false, changed: false },
      'm1:2': { throw: { code: 'ATTACHMENT_FILE_GONE', message: '…' } },
    })
    expect(await readAttachmentPreview('s', { messageId: 'm1', index: 0 }, true)).toEqual({ src: `data:image/png;base64,${PNG}`, mark: 'changed' })
    expect(await readAttachmentPreview('s', { messageId: 'm1', index: 1 }, false)).toEqual({})
    expect(await readAttachmentPreview('s', { messageId: 'm1', index: 2 }, false)).toEqual({ mark: 'gone' })
    expect(await readAttachmentPreview('s', { messageId: 'm9', index: 0 }, true)).toEqual({})
  })
})

describe('气泡里的附件(新后端)', () => {
  beforeEach(() => {
    settleBackendKind('next')
    useStageStore.setState({ locale: 'zh' })
  })
  afterEach(() => {
    settleBackendKind('legacy')
    configureAttachmentPreviewApi(undefined)
  })

  it('图格画 workspace.attachment 答的字节;改过了在底边压一条「发送后改过」', async () => {
    fakeWorkspace({ 'm1:0': { name: 'shot.png', mime: 'image/png', bytes: 3, kind: 'image', text: null, data: PNG, truncated: false, changed: true } })
    render(<UserImages sessionId="s" images={[image('m1', 0)]} />)
    const img = await screen.findByRole('img', { name: 'shot.png' })
    expect(img.getAttribute('src')).toBe(`data:image/png;base64,${PNG}`)
    expect(document.querySelector('[data-attachment-mark="changed"]')?.textContent).toBe(t('chat.attachment.changed'))
  })

  it('文件不在了:图格是诚实态(名字 + 「文件已不在」);文件 chip 后面跟一句;没有标记的 chip 与从前一样(没有外包那一层)', async () => {
    fakeWorkspace({
      'm1:0': { throw: { code: 'ATTACHMENT_FILE_GONE', message: '…' } },
      'm1:1': { throw: { code: 'ATTACHMENT_FILE_GONE', message: '…' } },
      'm1:2': { name: 'notes.md', mime: 'text/markdown', bytes: 9, kind: 'text', text: 'x', data: null, truncated: false, changed: false },
    })
    render(<UserImages sessionId="s" images={[image('m1', 0)]} />)
    expect(await screen.findByText(t('chat.attachment.gone'))).toBeTruthy()
    expect(screen.getByText('shot.png')).toBeTruthy()
    render(<UserFiles sessionId="s" attachments={[file('m1', 1), file('m1', 2)]} />)
    // 图格那一句 + 第一枚 chip 那一句;第二枚没有标记,就是那一枚 chip 本身。
    await waitFor(() => expect(screen.getAllByText(t('chat.attachment.gone'))).toHaveLength(2))
    expect(document.querySelectorAll('[data-attachment-mark]')).toHaveLength(2)
    expect(document.querySelectorAll('[data-testid="user-attachments"] > [data-ref-kind]')).toHaveLength(1)
  })

  it('同一件附件只问一次(两处同时在看)', async () => {
    const asked = fakeWorkspace({ 'm1:1': { name: 'notes.md', mime: 'text/markdown', bytes: 9, kind: 'text', text: 'x', data: null, truncated: false, changed: true } })
    render(
      <>
        <UserFiles sessionId="s" attachments={[file('m1', 1)]} />
        <UserFiles sessionId="s" attachments={[file('m1', 1)]} />
      </>,
    )
    expect(await screen.findAllByText(t('chat.attachment.changed'))).toHaveLength(2)
    expect(asked).toEqual([{ messageId: 'm1', index: 1 }])
  })
})
