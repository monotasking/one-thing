import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'
import { canonicalPath, isWithin } from '@onething/backend-next/permission'
import { FILE_LINES_DEFAULT_LIMIT, fileLinesSource, type HandleSource } from '@onething/backend-next/handle'
import { OutputLog } from './toolkit-output-log.js'

export const OUTPUTS_KEPT_MS = 7 * 24 * 60 * 60 * 1000
export const OUTPUTS_TOTAL_LIMIT_BYTES = 1024 * 1024 * 1024
export const OUTPUTS_SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000
export const OUTPUT_LOG_LIMIT_BYTES = 50 * 1024 * 1024

export const OUTPUT_HANDLE_KIND = 'output'

export function outputHandleSource(): HandleSource {
  return fileLinesSource({ kind: OUTPUT_HANDLE_KIND, defaultLimit: FILE_LINES_DEFAULT_LIMIT, segmented: false })
}

const OUTPUTS_DIR_NAME = 'outputs'
const LOG_NAME_PREFIX = 'live-'

export interface ToolOutputsOptions {
  readonly sessionsDir: string
  readonly clock: Clock
  readonly log: Logger
  readonly totalLimitBytes?: number
  readonly logLimitBytes?: number
}

export interface SessionOutputs {
  owns(file: string): Promise<boolean>
  markRead(file: string): Promise<void>
  callLogFile(callId: string): string
  openLog(file: string): OutputLog
}

interface KeptFile {
  readonly file: string
  readonly bytes: number
  readonly usedAt: number
}

export class ToolOutputs {
  private readonly openLogs = new Set<OutputLog>()
  private lastSweepAt: number | null = null
  private sweeping: Promise<void> = Promise.resolve()

  constructor(private readonly options: ToolOutputsOptions) {}

  dirOf(sessionId: string): string {
    return path.join(this.options.sessionsDir, sessionId, OUTPUTS_DIR_NAME)
  }

  async save(sessionId: string, callId: string, text: string): Promise<string> {
    const dir = this.dirOf(sessionId)
    await fs.mkdir(dir, { recursive: true, mode: 0o700 })
    const file = path.join(dir, nextFileName(callId, await this.savedUnder(sessionId, callId)))
    await fs.writeFile(file, text, { mode: 0o600, flag: 'wx' })
    await this.markUsed(file)
    this.sweepWhenDue()
    return file
  }

  async read(sessionId: string, callId: string): Promise<string | null> {
    const latest = (await this.savedUnder(sessionId, callId)).at(-1)
    return latest === undefined ? null : fs.readFile(path.join(this.dirOf(sessionId), fileNameOf(callId, latest)), 'utf8').catch(() => null)
  }

  ofSession(sessionId: string): SessionOutputs {
    const owns = async (file: string): Promise<boolean> => isWithin(await canonicalPath(file), await canonicalPath(this.dirOf(sessionId)))
    return {
      owns,
      markRead: async (file) => { if (await owns(file)) await this.markUsed(file) },
      callLogFile: (callId) => path.join(this.dirOf(sessionId), `${LOG_NAME_PREFIX}${callId.replace(/[^A-Za-z0-9._-]/g, '_')}-${this.options.clock.now().toString(36)}.log`),
      openLog: (file) => this.openLog(file),
    }
  }

  async removeSession(sessionId: string): Promise<void> {
    try {
      await fs.rm(this.dirOf(sessionId), { recursive: true, force: true })
    } catch (err) {
      this.options.log.warn('tool outputs of a session could not be removed', { sessionId, err })
    }
  }

  async removeUnrecordedSession(sessionId: string): Promise<void> {
    await this.removeSession(sessionId)
    await fs.rmdir(path.dirname(this.dirOf(sessionId))).catch(() => undefined)
  }

  sweep(): Promise<void> {
    this.lastSweepAt = this.options.clock.now()
    this.sweeping = this.sweeping.then(() => this.sweepNow()).catch((err: unknown) => { this.options.log.warn('tool outputs sweep failed', { err }) })
    return this.sweeping
  }

  async dispose(): Promise<void> {
    await this.sweeping
  }

  private sweepWhenDue(): void {
    if (this.lastSweepAt !== null && this.options.clock.now() - this.lastSweepAt < OUTPUTS_SWEEP_INTERVAL_MS) return
    void this.sweep()
  }

  private async sweepNow(): Promise<void> {
    const oldestKept = this.options.clock.now() - OUTPUTS_KEPT_MS
    const kept = (await this.files()).sort((a, b) => a.usedAt - b.usedAt)
    let total = kept.reduce((sum, { bytes }) => sum + bytes, 0)
    const limit = this.options.totalLimitBytes ?? OUTPUTS_TOTAL_LIMIT_BYTES
    const writing = new Set([...this.openLogs].flatMap((log) => [...log.files]))
    let removed = 0
    for (const { file, bytes, usedAt } of kept) {
      if (writing.has(file)) continue
      if (usedAt >= oldestKept && total <= limit) break
      await fs.rm(file, { force: true })
      total -= bytes
      removed += 1
    }
    if (removed > 0) this.options.log.info('tool outputs removed', { removed, totalBytes: total })
  }

  private async files(): Promise<KeptFile[]> {
    const sessionIds = await fs.readdir(this.options.sessionsDir).catch(() => [])
    const perSession = await Promise.all(sessionIds.map(async (sessionId) => {
      const dir = this.dirOf(sessionId)
      const names = await fs.readdir(dir).catch(() => [])
      return Promise.all(names.map(async (name): Promise<KeptFile | null> => {
        const file = path.join(dir, name)
        const stat = await fs.lstat(file).catch(() => null)
        return stat === null || !stat.isFile() ? null : { file, bytes: stat.size, usedAt: stat.mtimeMs }
      }))
    }))
    return perSession.flat().filter((file): file is KeptFile => file !== null)
  }

  private async savedUnder(sessionId: string, callId: string): Promise<number[]> {
    const stem = stemOf(callId)
    const names = await fs.readdir(this.dirOf(sessionId)).catch(() => [])
    return names.flatMap((name) => {
      const [, nameStem, repeat] = /^([^~]*)(?:~(\d+))?\.log$/.exec(name) ?? []
      return nameStem === stem ? [Number(repeat ?? 1)] : []
    }).sort((a, b) => a - b)
  }

  private openLog(file: string): OutputLog {
    const log = new OutputLog({ file, limitBytes: this.options.logLimitBytes ?? OUTPUT_LOG_LIMIT_BYTES, log: this.options.log })
    this.openLogs.add(log)
    void log.closed.then(async () => {
      await Promise.all(log.files.map((each) => this.markUsed(each)))
      this.openLogs.delete(log)
    })
    this.sweepWhenDue()
    return log
  }

  private async markUsed(file: string): Promise<void> {
    const usedAt = this.options.clock.now() / 1000
    await fs.utimes(file, usedAt, usedAt).catch(() => undefined)
  }
}

function nextFileName(callId: string, taken: readonly number[]): string {
  return fileNameOf(callId, (taken.at(-1) ?? 0) + 1)
}

function fileNameOf(callId: string, repeat: number): string {
  return `${stemOf(callId)}${repeat === 1 ? '' : `~${repeat}`}.log`
}

function stemOf(callId: string): string {
  const safe = callId.replace(/[^A-Za-z0-9._-]/g, '_')
  return safe.startsWith(LOG_NAME_PREFIX) ? `call-${safe}` : safe
}
