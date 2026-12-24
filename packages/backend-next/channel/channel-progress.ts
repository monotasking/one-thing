import type { SessionChannel } from '@onething/contract/session-records'
import type { TaskRow } from '@onething/contract/task'
import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'
import type { Channel, ChannelProgress, ChannelProgressLine, Channels } from './channel-registry.js'

export const CHANNEL_PROGRESS_DELAY_MS = 200

export interface ChannelProgressDeps {
  readonly channels: Channels
  readonly seatOf: (sessionId: string) => SessionChannel | null
  readonly rowsOf: (seat: SessionChannel) => Promise<readonly TaskRow[]>
  readonly clock: Clock
  readonly log: Logger
}

export class ChannelProgressWatch {
  private readonly scheduled = new Map<string, () => void>()
  private readonly shown = new Map<string, string>()
  private reporting: Promise<void> = Promise.resolve()

  constructor(private readonly deps: ChannelProgressDeps) {}

  noted(sessionId: string): void {
    const seat = this.deps.seatOf(sessionId)
    if (seat === null || this.showing(seat) === null) return
    const key = `${seat.id}/${seat.peer.id}`
    if (this.scheduled.has(key)) return
    this.scheduled.set(key, this.deps.clock.setTimeout(() => {
      this.scheduled.delete(key)
      this.reporting = this.reporting.then(() => this.report(key, seat))
        .catch((err: unknown) => { this.deps.log.warn('channel progress not shown', { channel: seat.id, err }) })
    }, CHANNEL_PROGRESS_DELAY_MS))
  }

  dispose(): void {
    for (const cancel of this.scheduled.values()) cancel()
    this.scheduled.clear()
  }

  private showing(seat: SessionChannel): (Channel & Required<Pick<Channel, 'progress'>>) | null {
    const channel = this.deps.channels.get(seat.id)
    return channel === null || channel.progress === undefined || channel.abilities.progress === 'none' ? null : channel as Channel & Required<Pick<Channel, 'progress'>>
  }

  private async report(key: string, seat: SessionChannel): Promise<void> {
    const progress = progressOf(await this.deps.rowsOf(seat), seat)
    const channel = this.showing(seat)
    if (channel === null || !channel.connected()) {
      this.shown.delete(key)
      return
    }
    const next = JSON.stringify(progress)
    if ((this.shown.get(key) ?? '[]') === next) return
    if (progress.length === 0) this.shown.delete(key)
    else this.shown.set(key, next)
    channel.progress(seat.peer.id, progress)
  }
}

function progressOf(rows: readonly TaskRow[], seat: SessionChannel): ChannelProgress {
  const isPrivate = seat.peer.kind !== 'group'
  return rows.filter((row) => (row.state === 'running' || row.state === 'waiting') && (isPrivate || row.program === 'session')).map((row): ChannelProgressLine => ({
    thread: row.program === 'session' && row.parentId === null ? null : row.label,
    state: row.state,
    doing: isPrivate ? row.waitingOn?.label ?? row.doing : null,
  }))
}
