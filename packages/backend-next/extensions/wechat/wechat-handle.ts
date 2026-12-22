import { randomUUID } from 'node:crypto'
import type { ExtensionApi, HandleNamer, HandleSource } from '@onething/backend-next/extension'
import type { OutboxDraft, WechatOutbox } from './wechat-outbox.js'

export const WECHAT_HANDLE_NAME = '微信'
export const WECHAT_HANDLE_KIND = 'wechat'

export function wechatNames(channelId: string): HandleNamer {
  return (identity) => {
    const channel = identity.channel
    if (channel === null || channel.id !== channelId) return []
    return [{ name: WECHAT_HANDLE_NAME, label: `WeChat chat with "${channel.peer.name ?? channel.peer.id}" (the user reads you here)`, read: false, write: true, state: null, source: { kind: WECHAT_HANDLE_KIND, ref: channel.peer.id } }]
  }
}

export function wechatHandleSource(api: ExtensionApi, outbox: WechatOutbox): HandleSource {
  return {
    kind: WECHAT_HANDLE_KIND,
    unit: '条',
    defaultLimit: 0,
    extent: () => Promise.resolve(null),
    read: () => Promise.resolve([]),
    write: async (row, input) => {
      const text = input.text?.trim() ?? ''
      const drafts: OutboxDraft[] = input.files.length === 0
        ? [{ kind: 'text', id: `write:${randomUUID()}`, text }]
        : input.files.map((file, index) => ({ kind: 'file', id: `write:${randomUUID()}`, caption: index === 0 && text.length > 0 ? text : file.name, file }))
      if (input.files.length === 0 && text.length === 0) throw new Error(api.texts.section('wechat-handle.md', 'empty'))
      for (const draft of drafts) await outbox.enqueue(row.source.ref, draft)
      return api.texts.section('wechat-handle.md', input.files.length === 0 ? 'sent' : 'sent-files', { count: input.files.length })
    },
  }
}
