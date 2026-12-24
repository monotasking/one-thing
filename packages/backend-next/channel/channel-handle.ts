import { randomUUID } from 'node:crypto'
import type { SessionChannelPeer } from '@onething/contract/session-records'
import type { ExtensionTexts } from '@onething/backend-next/extension'
import type { HandleNamer, HandleSource } from '@onething/backend-next/handle'
import type { Channel, Channels } from './channel-registry.js'

const CHANNEL_KIND = 'channel'
const CHANNEL_TEXT_FILE = 'channel/channel-handle.md'

export const CHANNEL_TEXT_FILES: readonly string[] = [CHANNEL_TEXT_FILE]

export function channelNames(channels: Channels, texts: ExtensionTexts): HandleNamer {
  return (identity) => {
    if (identity.parentId !== null) return []
    const seat = identity.channel
    return channels.list().filter((channel) => seat === null || channel.id === seat.id).map((channel) => {
      const peer = seat?.peer ?? channel.owner()
      const unavailable = unavailableKey(channel, peer)
      return {
        name: channel.label, label: `${seat === null ? ownerLabel(channel) : seatLabel(channel, seat.peer)}; ${abilitiesText(channel)}`,
        read: false, write: true, state: null, source: { kind: CHANNEL_KIND, ref: `${channel.id}/${peer?.id ?? ''}` },
        ...(unavailable === null ? {} : { unavailable: texts.section(CHANNEL_TEXT_FILE, unavailable, { name: channel.label }) }),
      }
    })
  }
}

function unavailableKey(channel: Channel, peer: SessionChannelPeer | null): string | null {
  if (!channel.connected()) return 'offline'
  return peer === null ? 'no-owner' : null
}

function seatLabel(channel: Channel, peer: SessionChannelPeer): string {
  return `${channel.label} chat with "${peer.name ?? peer.id}" (${peer.kind === 'group' ? 'the group reads' : 'the user reads'} you here)`
}

function ownerLabel(channel: Channel): string {
  return `the user's own ${channel.label}, only when they ask you to send something there`
}

function abilitiesText({ abilities }: Channel): string {
  return `${abilities.files ? 'text and files' : 'text only'}${abilities.tables ? '' : ', no tables'}`
}

export function channelHandleSource(channels: Channels, texts: ExtensionTexts): HandleSource {
  return {
    kind: CHANNEL_KIND,
    unit: '条',
    defaultLimit: 0,
    extent: () => Promise.resolve(null),
    read: () => Promise.resolve([]),
    write: async (row, input) => {
      const say = (key: string, values: Readonly<Record<string, string | number>> = {}): string => texts.section(CHANNEL_TEXT_FILE, key, { name: row.name, ...values })
      const cut = row.source.ref.indexOf('/')
      const channel = channels.get(row.source.ref.slice(0, cut))
      if (channel === null || !channel.connected()) throw new Error(say('offline'))
      const text = input.text?.trim() ?? ''
      if (text.length === 0 && input.files.length === 0) throw new Error(say('empty'))
      await channel.send(row.source.ref.slice(cut + 1), { id: randomUUID(), text: text.length === 0 ? null : text, files: input.files })
      return input.files.length === 0 ? say('sent') : say('sent-files', { count: input.files.length })
    },
  }
}
