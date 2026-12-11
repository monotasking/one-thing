import type { ContractClient } from '@onething/client-next/client-next-client'
import { workspaceContract, type WorkspaceContract } from '@onething/contract/workspace'
import { useEffect, useState } from 'react'
import { useLegacyAttachmentImage, type AttachmentImageState, type AttachmentMark, type AttachmentPreviewReads } from '../attachment-image'
import type { MessageAttachmentMetadata, MessageAttachmentSlot } from '../message-attachments'
import { nextApi } from './next-connection'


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

let workspaceApi: () => Promise<ContractClient<WorkspaceContract>> = () => nextApi(workspaceContract)

export function configureAttachmentPreviewApi(api: (() => Promise<ContractClient<WorkspaceContract>>) | undefined): void {
  workspaceApi = api ?? (() => nextApi(workspaceContract))
  previews.clear()
}

function keyOf(sessionId: string, slot: MessageAttachmentSlot, image: boolean): string {
  return `${sessionId}\u0000${slot.messageId}\u0000${slot.index}\u0000${image ? 'image' : 'mark'}`
}

export async function readAttachmentPreview(sessionId: string, slot: MessageAttachmentSlot, image: boolean): Promise<Preview> {
  try {
    const client = await workspaceApi()
    const answer = await client.queries.attachment({ sessionId, messageId: slot.messageId, index: slot.index })
    if (image && answer.kind === 'image' && answer.data) return { src: `data:${answer.mime};base64,${answer.data}` }
    return {}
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

const NOTHING: MessageAttachmentMetadata = { id: '', fileName: '' }

function useNextAttachmentImage(sessionId: string, attachment: MessageAttachmentMetadata): AttachmentImageState {
  const slot = attachment.slot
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

export function nextAttachmentPreview(): AttachmentPreviewReads {
  return READS
}

if (import.meta.hot) import.meta.hot.dispose(() => previews.clear())
