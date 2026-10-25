import { useEffect, useMemo, useState } from 'react'
import { chooseBackend } from './backends'
import { chatPort } from './chat-port'
import type { MessageAttachmentMetadata } from './message-attachments'
import { nextAttachmentPreview } from './next/attachment-preview-next'
import { fileUrlOf } from './viewer-kinds'

/**
 * **气泡里一件附件的预览**:图的字节(`useAttachmentImage`)与那一件此刻的标记(`useAttachmentMark`)。
 *
 * ── 两套后端(S4-b 笔 9)────────────────────────────────────────────────
 * 读法随后端而变,经 `AttachmentPreviewReads` 这一组 hook 走,只在 `backends.ts` 挑(一程只连一台后端,同一个组件这一生
 * 调到的永远是同一组,不违反 hook 的次序规矩):
 *  · 旧后端 —— 这只文件下半截原有的那一套(在飞那一格读 `File`、落账的读内联字节 / blob / 落盘路径),没有标记;
 *  · 新后端 —— `next/attachment-preview-next.ts`:落了账的附件(带 `slot`)问 `workspace.attachment`,图答字节,
 *    文件发送后改过、文件已不在两种标记跟着答;在飞那一格(还只有 `File`)照旧走下面那一套。
 */

export interface AttachmentImageState {
  readonly src?: string
  readonly status: 'loading' | 'ready' | 'unavailable'
  /** 这件附件此刻的标记(新后端):发送后改过 / 文件已不在。缺席 = 没有可说的(或旧后端)。 */
  readonly mark?: AttachmentMark
}

/** 附件的两种标记(新后端的 `workspace.attachment`:`changed`、`ATTACHMENT_FILE_GONE`)。 */
export type AttachmentMark = 'changed' | 'gone'

/** 一组读法(hook)。 */
export interface AttachmentPreviewReads {
  useImage: (sessionId: string, attachment: MessageAttachmentMetadata) => AttachmentImageState
  useMark: (sessionId: string, attachment: MessageAttachmentMetadata) => AttachmentMark | undefined
}

interface ImageRequest {
  sessionId: string
  mimeType?: string
  file?: File
  base64?: string
  hash?: string
  filePath?: string
}

interface FileUrlEntry { src: string; readers: number }
const fileUrls = new Map<File, FileUrlEntry>()
interface BlobEntry { result: Promise<string | undefined>; readers: number; settled: boolean }
const blobReads = new Map<string, BlobEntry>()

function acquireFileUrl(file: File): { src: string; release: () => void } {
  let entry = fileUrls.get(file)
  if (!entry) {
    entry = { src: URL.createObjectURL(file), readers: 0 }
    fileUrls.set(file, entry)
  }
  entry.readers += 1
  const held = entry
  let released = false
  return {
    src: held.src,
    release: () => {
      if (released) return
      released = true
      held.readers -= 1
      if (held.readers === 0 && fileUrls.get(file) === held) {
        fileUrls.delete(file)
        if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(held.src)
      }
    },
  }
}

/** 同一会话的同一张图只读一次;最后一个使用者离开后释放缓存。 */
function acquireBlob(sessionId: string, hash: string): { result: Promise<string | undefined>; release: () => void } {
  const key = `${sessionId}:${hash}`
  let entry = blobReads.get(key)
  if (!entry) {
    const made: BlobEntry = { result: Promise.resolve(undefined), readers: 0, settled: false }
    made.result = (async () => {
      try {
        const { base64 } = await (await chatPort()).readBlob(sessionId, hash)
        return base64 || undefined
      } catch {
        return undefined
      } finally {
        made.settled = true
        if (made.readers === 0 && blobReads.get(key) === made) blobReads.delete(key)
      }
    })()
    blobReads.set(key, made)
    entry = made
  }
  entry.readers += 1
  const held = entry
  let released = false
  return {
    result: held.result,
    release: () => {
      if (released) return
      released = true
      held.readers -= 1
      if (held.readers === 0 && held.settled && blobReads.get(key) === held) blobReads.delete(key)
    },
  }
}

function fallbackImage(request: ImageRequest): AttachmentImageState {
  return request.filePath
    ? { status: 'ready', src: fileUrlOf(request.filePath) }
    : { status: 'unavailable' }
}

function acquireImage(request: ImageRequest): {
  result: Promise<AttachmentImageState>
  release?: () => void
} {
  if (!request.mimeType) return { result: Promise.resolve({ status: 'unavailable' }) }
  if (request.file && typeof URL.createObjectURL === 'function') {
    try {
      const lease = acquireFileUrl(request.file)
      return { result: Promise.resolve({ status: 'ready', src: lease.src }), release: lease.release }
    } catch {
      // 原文件不能预览时继续尝试已持久化的字节或路径。
    }
  }
  if (request.base64) {
    return { result: Promise.resolve({ status: 'ready', src: `data:${request.mimeType};base64,${request.base64}` }) }
  }
  if (request.hash && request.sessionId) {
    const lease = acquireBlob(request.sessionId, request.hash)
    return {
      result: lease.result.then(base64 => base64
        ? { status: 'ready', src: `data:${request.mimeType};base64,${base64}` }
        : fallbackImage(request)),
      release: lease.release,
    }
  }
  return { result: Promise.resolve(fallbackImage(request)) }
}

/**
 * 图片字节独立加载;换会话/附件时立即撤掉旧 src,晚到结果不更新新图片。
 *
 * 这是旧后端那一套的读法,新后端在飞那一格(只有 `File`)也借它(`next/attachment-preview-next.ts`)。
 */
export function useLegacyAttachmentImage(sessionId: string, attachment: MessageAttachmentMetadata): AttachmentImageState {
  const file = attachment.file
  const mimeType = attachment.image?.mimeType
  const data = attachment.image?.base64Data
  const base64 = typeof data === 'string' ? data : undefined
  const hash = typeof data === 'object' ? data?.hash : undefined
  const filePath = attachment.filePath
  const request = useMemo(() => ({ sessionId, file, mimeType, base64, hash, filePath }),
    [sessionId, file, mimeType, base64, hash, filePath])
  const [loaded, setLoaded] = useState<{ request: ImageRequest; state: AttachmentImageState }>()

  useEffect(() => {
    let current = true
    const lease = acquireImage(request)
    void lease.result.then(state => {
      if (current) setLoaded({ request, state })
    })
    return () => {
      current = false
      lease.release?.()
    }
  }, [request])

  return loaded?.request === request ? loaded.state
    : { status: mimeType ? 'loading' : 'unavailable' }
}

const noMark = (): undefined => undefined

/** 两组读法(工厂是模块级常量:`chooseBackend` 按工厂身份造一次)。 */
const legacyPreview = (): AttachmentPreviewReads => ({ useImage: useLegacyAttachmentImage, useMark: noMark })
const nextPreview = (): AttachmentPreviewReads => nextAttachmentPreview()

function previewReads(): AttachmentPreviewReads {
  return chooseBackend({ legacy: legacyPreview, next: nextPreview })
}

/** 这件附件那张图(气泡外的图格读它)。 */
export function useAttachmentImage(sessionId: string, attachment: MessageAttachmentMetadata): AttachmentImageState {
  return previewReads().useImage(sessionId, attachment)
}

/** 这件附件此刻的标记(气泡里的文件引用读它);没有可说的 = undefined。 */
export function useAttachmentMark(sessionId: string, attachment: MessageAttachmentMetadata): AttachmentMark | undefined {
  return previewReads().useMark(sessionId, attachment)
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    if (typeof URL.revokeObjectURL === 'function') {
      for (const entry of fileUrls.values()) URL.revokeObjectURL(entry.src)
    }
    fileUrls.clear()
    blobReads.clear()
  })
}
