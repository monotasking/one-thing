import type { NoticeAttachment, SessionChannelPeer } from '@onething/contract/session-records'
import type { TaskState } from '@onething/contract/task'

export interface ChannelAbilities {
  readonly files: boolean
  readonly tables: boolean
  readonly progress: 'none' | 'typing' | 'edit' | 'card'
}

export interface ChannelContent {
  readonly id: string
  readonly text: string | null
  readonly files: readonly NoticeAttachment[]
}

export interface ChannelProgressLine {
  readonly thread: string | null
  readonly state: TaskState
  readonly doing: string | null
}

export type ChannelProgress = readonly ChannelProgressLine[]

export interface Channel {
  readonly id: string
  readonly label: string
  readonly abilities: ChannelAbilities
  connected(): boolean
  owner(): SessionChannelPeer | null
  send(peerId: string, content: ChannelContent): Promise<void>
  progress?(peerId: string, progress: ChannelProgress): void
}

export interface ChannelRegistrations {
  register(channel: Channel): () => void
}

const CHANNEL_ID = /^[^\s/]+$/
const CHANNEL_LABEL = /^(?!\d+$)[^\s#:]+$/

export class Channels implements ChannelRegistrations {
  private readonly byId = new Map<string, Channel>()

  register(channel: Channel): () => void {
    if (!CHANNEL_ID.test(channel.id)) throw new Error(`渠道 id 不能有空白或斜杠:${JSON.stringify(channel.id)}`)
    if (!CHANNEL_LABEL.test(channel.label)) throw new Error(`渠道 ${channel.id} 的名字要能写成 #名字,不能是纯数字、不能有空白、# 或冒号:${JSON.stringify(channel.label)}`)
    const clash = this.list().find((other) => other.id === channel.id || other.label === channel.label)
    if (clash !== undefined) throw new Error(`渠道 ${channel.id}(${channel.label})与已经登记的 ${clash.id}(${clash.label})重了`)
    this.byId.set(channel.id, channel)
    return () => { if (this.byId.get(channel.id) === channel) this.byId.delete(channel.id) }
  }

  get(id: string): Channel | null {
    return this.byId.get(id) ?? null
  }

  list(): readonly Channel[] {
    return [...this.byId.values()]
  }
}
