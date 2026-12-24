import type { Channel, ExtensionApi } from '@onething/backend-next/extension'
import type { WechatBot } from './wechat-bot.js'
import type { WechatOutbox } from './wechat-outbox.js'
import type { WechatState } from './wechat-state.js'
import type { WechatTyping } from './wechat-typing.js'

export const WECHAT_LABEL = '微信'

export interface WechatChannelDeps {
  readonly api: ExtensionApi
  readonly channelId: string
  readonly bot: WechatBot
  readonly state: WechatState
  readonly outbox: WechatOutbox
  readonly typing: WechatTyping
}

export function wechatChannel({ api, channelId, bot, state, outbox, typing }: WechatChannelDeps): Channel {
  return {
    id: channelId,
    label: WECHAT_LABEL,
    abilities: { files: true, tables: false, progress: 'typing' },
    connected: () => bot.connected(),
    owner: () => {
      const id = state.account()?.name
      const contact = id === undefined ? null : state.contact(id)
      return id === undefined || contact === null ? null : { kind: 'user', id, ...(contact.name === undefined ? {} : { name: contact.name }) }
    },
    send: async (peerId, { id, text, files }) => {
      if (state.contact(peerId) === null) throw new Error(api.texts.section('wechat-channel.md', 'no-contact'))
      if (files.length === 0) {
        await outbox.enqueue(peerId, { kind: 'text', id: `write:${id}`, text: text ?? '' })
        return
      }
      for (const [index, file] of files.entries()) await outbox.enqueue(peerId, { kind: 'file', id: `write:${id}:${index}`, caption: index === 0 && text !== null ? text : file.name, file })
    },
    progress: (peerId, progress) => { typing.show(peerId, progress.some((line) => line.thread === null && line.state === 'running')) },
  }
}
