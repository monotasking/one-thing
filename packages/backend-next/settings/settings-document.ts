import { promises as fs, watch, type FSWatcher } from 'node:fs'
import path from 'node:path'
import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'
import type { Storage } from '@onething/backend-next/storage'

export const SETTINGS_RELOAD_DEBOUNCE_MS = 200

export interface StoredSection {
  readonly version: number
  readonly value: Record<string, unknown>
}

export type StoredSections = Readonly<Record<string, StoredSection>>

export interface SettingsDocumentOptions {
  readonly storage: Storage
  readonly clock: Clock
  readonly log: Logger
  readonly reloaded: () => void
}

export class SettingsDocument {
  private stored: StoredSections = {}
  private lastWrittenText: string | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private watcher: FSWatcher | null = null
  private cancelReload: () => void = () => {}

  constructor(readonly file: string, private readonly options: SettingsDocumentOptions) {}

  async load(): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true })
    this.stored = (await this.readFile()) ?? {}
    this.startWatching()
  }

  sections(): StoredSections {
    return this.stored
  }

  serial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task)
    this.queue = run.catch(() => undefined)
    return run
  }

  async put(id: string, section: StoredSection): Promise<void> {
    this.stored = { ...this.stored, [id]: section }
    const text = `${JSON.stringify(this.stored, null, 2)}\n`
    this.lastWrittenText = text
    await this.options.storage.writeAtomic(this.file, text)
  }

  async close(): Promise<void> {
    this.cancelReload()
    this.watcher?.close()
    this.watcher = null
    await this.queue
  }

  private async readFile(): Promise<Record<string, StoredSection> | null> {
    let text: string
    try {
      text = await fs.readFile(this.file, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {}
      throw err
    }
    if (text === this.lastWrittenText) return null
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch (err) {
      this.options.log.warn('settings file is not valid JSON, keeping current values', { file: this.file, err })
      return null
    }
    if (!isRecord(parsed)) {
      this.options.log.warn('settings file is not an object, keeping current values', { file: this.file })
      return null
    }
    const out: Record<string, StoredSection> = {}
    for (const [id, raw] of Object.entries(parsed)) {
      if (isRecord(raw) && typeof raw.version === 'number' && isRecord(raw.value)) out[id] = { version: raw.version, value: raw.value }
      else this.options.log.warn('settings section has no { version, value } shape, ignored', { file: this.file, section: id })
    }
    return out
  }

  private startWatching(): void {
    try {
      this.watcher = watch(path.dirname(this.file), { persistent: false }, (_event, name) => {
        if (name !== null && name !== path.basename(this.file)) return
        this.cancelReload()
        this.cancelReload = this.options.clock.setTimeout(() => {
          this.serial(() => this.reload()).catch((err: unknown) => { this.options.log.warn('settings reload failed', { file: this.file, err }) })
        }, SETTINGS_RELOAD_DEBOUNCE_MS)
      })
      this.watcher.on('error', () => {})
    } catch {
      this.watcher = null
    }
  }

  private async reload(): Promise<void> {
    const fresh = await this.readFile()
    if (fresh === null) return
    this.stored = fresh
    this.options.reloaded()
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
