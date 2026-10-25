import type { ContractClient } from '@onething/client-next/client-next-client'
import { workspaceContract, type WorkspaceContract } from '@onething/contract/workspace'
import { useEffect, useState } from 'react'
import { useLegacyAttachmentImage, type AttachmentImageState, type AttachmentMark, type AttachmentPreviewReads } from '../attachment-image'
import type { MessageAttachmentMetadata, MessageAttachmentSlot } from '../message-attachments'
import { nextApi } from './next-connection'

/**
 * **新后端气泡里附件的预览**(S4-b 笔 9;接缝在 `../attachment-image.ts`;正本 `docs/design/rewrite-2026-10/workspace.md` §5)。
 *
 * 落了账的附件带 `slot`(哪条用户消息的第几个,`folded-view.ts` 摆出来的),按它问 `workspace.attachment` —— 后端照附件
 * 记录里的绝对路径读(chat 会话也行),图答字节;**发送之后改过**答 `changed`,**文件不在了**答 `ATTACHMENT_FILE_GONE`:
 * 这两件就是气泡里那两种标记(模型那头同样会被告知,`attachments.md` §3)。在飞那一格还没有 `slot`、手里是 `File`,
 * 照旧走旧那一套的读法(`useLegacyAttachmentImage` 的 `File` 那一支)。
 *
 * 文件那一种(非图)也问一次 —— 只为那两种标记;答回来的正文不留。
 *
 * 一件附件一格,按 (会话, 消息, 第几个, 要不要字节) 记;同一件只问一次,最后一个看它的人离开、而且问完了,就扔掉
 * (图的字节可能很大,不常驻;与旧那一套 blob 读法同一个形)。问不到(连不上、消息删了)= 没有标记、图画诚实态。
 */

interface Preview {
  readonly src?: string
  readonly mark?: AttachmentMark
}

interface Entry {
  result: Promise<Preview>
  readers: number
  settled: boolean
}

const previews = new Map<string, Entry>()

/** 测试换掉它(假 fetch 喂的 `Transport`)。 */
let workspaceApi: () => Promise<ContractClient<WorkspaceContract>> = () => nextApi(workspaceContract)

export function configureAttachmentPreviewApi(api: (() => Promise<ContractClient<WorkspaceContract>>) | undefined): void {
  workspaceApi = api ?? (() => nextApi(workspaceContract))
  previews.clear()
}

function keyOf(sessionId: string, slot: MessageAttachmentSlot, image: boolean): string {
  return `${sessionId}\u0000${slot.messageId}\u0000${slot.index}\u0000${image ? 'image' : 'mark'}`
}

/** 问一次。答回来的图换成 data URL;文件那一种只留标记。 */
export async function readAttachmentPreview(sessionId: string, slot: MessageAttachmentSlot, image: boolean): Promise<Preview> {
  try {
    const client = await workspaceApi()
    const answer = await client.queries.attachment({ sessionId, messageId: slot.messageId, index: slot.index })
    const mark: Preview = answer.changed ? { mark: 'changed' } : {}
    if (image && answer.kind === 'image' && answer.data) return { src: `data:${answer.mime};base64,${answer.data}`, ...mark }
    return mark
  } catch (error) {
    return (error as { code?: unknown } | null)?.code === 'ATTACHMENT_FILE_GONE' ? { mark: 'gone' } : {}
  }
}

function acquire(sessionId: string, slot: MessageAttachmentSlot, image: boolean): { result: Promise<Preview>; release: () => void } {
  const key = keyOf(sessionId, slot, image)
  let entry = previews.get(key)
  if (!entry) {
    const made: Entry = { result: Promise.resolve({}), readers: 0, settled: false }
    made.result = readAttachmentPreview(sessionId, slot, image).finally(() => {
      made.settled = true
      if (made.readers === 0 && previews.get(key) === made) previews.delete(key)
    })
    previews.set(key, made)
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
      if (held.readers === 0 && held.settled && previews.get(key) === held) previews.delete(key)
    },
  }
}

/** 这件附件的预览;还没问完 = undefined。换了附件当场撤掉旧的,晚到的不落在新那一件上。 */
function usePreview(sessionId: string, slot: MessageAttachmentSlot | undefined, image: boolean): Preview | undefined {
  const key = slot ? keyOf(sessionId, slot, image) : undefined
  const [loaded, setLoaded] = useState<{ key: string; preview: Preview }>()
  const messageId = slot?.messageId
  const index = slot?.index
  useEffect(() => {
    if (key === undefined || messageId === undefined || index === undefined) return
    let current = true
    const lease = acquire(sessionId, { messageId, index }, image)
    void lease.result.then((preview) => {
      if (current) setLoaded({ key, preview })
    })
    return () => {
      current = false
      lease.release()
    }
  }, [key, sessionId, messageId, index, image])
  return key !== undefined && loaded?.key === key ? loaded.preview : undefined
}

/** 在飞那一格以外的附件,旧读法拿到的是这一件(没有 mime → 当场答不画,一个请求都不发)。 */
const NOTHING: MessageAttachmentMetadata = { id: '', fileName: '' }

function useNextAttachmentImage(sessionId: string, attachment: MessageAttachmentMetadata): AttachmentImageState {
  const slot = attachment.slot
  // 两只 hook 每次都调(次序不变);在飞那一格(没有 slot)只用旧那一套的答案,落了账的只用新的。
  const inFlight = useLegacyAttachmentImage(sessionId, slot ? NOTHING : attachment)
  const preview = usePreview(sessionId, attachment.image ? slot : undefined, true)
  if (!slot) return inFlight
  if (!attachment.image) return { status: 'unavailable' }
  if (!preview) return { status: 'loading' }
  const mark = preview.mark ? { mark: preview.mark } : {}
  return preview.src ? { status: 'ready', src: preview.src, ...mark } : { status: 'unavailable', ...mark }
}

function useNextAttachmentMark(sessionId: string, attachment: MessageAttachmentMetadata): AttachmentMark | undefined {
  return usePreview(sessionId, attachment.slot, false)?.mark
}

const READS: AttachmentPreviewReads = { useImage: useNextAttachmentImage, useMark: useNextAttachmentMark }

/** 新后端那一组读法(`../attachment-image.ts` 经 `backends.ts` 挑中它)。 */
export function nextAttachmentPreview(): AttachmentPreviewReads {
  return READS
}

if (import.meta.hot) import.meta.hot.dispose(() => previews.clear())
