import { promises as fs, watch, type FSWatcher } from 'node:fs'
import path from 'node:path'
import { ContractError } from '@onething/contract/contract-define'
import type { ExtensionSettingsSpec } from '@onething/contract/extension-manifest'
import type { SettingsSection } from '@onething/contract/settings'
import { z } from 'zod'
import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'
import type { SignalBus } from '@onething/backend-next/signal'
import type { Storage } from '@onething/backend-next/storage'

export const SETTINGS_SECTION_LIMIT_BYTES = 64 * 1024
export const SETTINGS_CHANGED_SIGNAL = 'settings.changed'
export const SETTINGS_RELOAD_DEBOUNCE_MS = 200

export type SettingsListener = (value: Record<string, unknown>, keys: readonly string[]) => void

interface StoredSection {
  readonly version: number
  readonly value: Record<string, unknown>
}

interface RegisteredSection {
  readonly spec: ExtensionSettingsSpec
  readonly defaults: Record<string, unknown>
  value: Record<string, unknown>
  error: string | null
  readonly listeners: Set<SettingsListener>
}

export interface SettingsOptions {
  readonly clock: Clock
  readonly log: Logger
  readonly signals: SignalBus
}

export class Settings {
  private readonly sections = new Map<string, RegisteredSection>()
  private stored: Record<string, StoredSection> = {}
  private lastWrittenText: string | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private watcher: FSWatcher | null = null
  private cancelReload: () => void = () => {}
  private readonly file: string

  private constructor(private readonly storage: Storage, private readonly options: SettingsOptions) {
    this.file = storage.pathOf('settings.json')
  }

  static async open(storage: Storage, options: SettingsOptions): Promise<Settings> {
    const settings = new Settings(storage, options)
    settings.stored = (await settings.readFile()) ?? {}
    settings.startWatching()
    return settings
  }

  register(id: string, spec: ExtensionSettingsSpec): void {
    if (this.sections.has(id)) throw new Error(`设置节重复登记:${id}`)
    const defaults = spec.schema.safeParse({})
    if (!defaults.success || !isRecord(defaults.data)) throw new Error(`扩展 ${id} 的设置 schema 必须对空对象 {} 给出缺省值(每个字段带 default 或 optional)`)
    const section: RegisteredSection = { spec, defaults: defaults.data, value: defaults.data, error: null, listeners: new Set() }
    this.sections.set(id, section)
    this.adopt(id, section)
  }

  get<T extends Record<string, unknown>>(id: string): T {
    return this.require(id).value as T
  }

  list(): SettingsSection[] {
    return [...this.sections.entries()].map(([id, section]) => this.row(id, section))
  }

  describe(id: string): SettingsSection & { schema: Record<string, unknown> } {
    const section = this.require(id)
    return { ...this.row(id, section), schema: z.toJSONSchema(section.spec.schema) as Record<string, unknown> }
  }

  patch(id: string, patch: Record<string, unknown>): Promise<SettingsSection> {
    return this.serial(async () => {
      const section = this.require(id)
      const parsed = section.spec.schema.safeParse({ ...section.value, ...patch })
      if (!parsed.success || !isRecord(parsed.data)) throw new ContractError('SETTINGS_INVALID', `设置 ${id} 改完不合 schema:${parsed.success ? '不是对象' : issueText(parsed.error)}`)
      const bytes = Buffer.byteLength(JSON.stringify(parsed.data))
      if (bytes > SETTINGS_SECTION_LIMIT_BYTES) throw new ContractError('SETTINGS_TOO_LARGE', `设置 ${id} 有 ${bytes} 字节,超过 ${SETTINGS_SECTION_LIMIT_BYTES}:设置只放偏好,目录类数据走扩展存储`)
      const keys = changedKeys(section.value, parsed.data)
      section.value = parsed.data
      section.error = null
      this.stored = { ...this.stored, [id]: { version: section.spec.version, value: parsed.data } }
      await this.writeFile()
      if (keys.length > 0) this.notify(id, section, keys)
      return this.row(id, section)
    })
  }

  onChange(id: string, listener: SettingsListener): () => void {
    const section = this.require(id)
    section.listeners.add(listener)
    return () => { section.listeners.delete(listener) }
  }

  async close(): Promise<void> {
    this.cancelReload()
    this.watcher?.close()
    this.watcher = null
    await this.queue
  }

  private adopt(id: string, section: RegisteredSection): void {
    const stored = this.stored[id]
    if (stored === undefined) {
      section.value = section.defaults
      section.error = null
      return
    }
    let value = stored.value
    if (stored.version !== section.spec.version) {
      if (section.spec.migrate === undefined || stored.version > section.spec.version) {
        section.value = section.defaults
        section.error = `文件里是版本 ${stored.version},schema 是版本 ${section.spec.version},没有迁移函数;用缺省值,文件没动`
        return
      }
      value = section.spec.migrate(value, stored.version)
      this.stored = { ...this.stored, [id]: { version: section.spec.version, value } }
      void this.serial(() => this.writeFile())
    }
    const parsed = section.spec.schema.safeParse(value)
    if (!parsed.success || !isRecord(parsed.data)) {
      section.value = section.defaults
      section.error = `文件里这一节不合 schema:${parsed.success ? '不是对象' : issueText(parsed.error)};用缺省值,文件没动`
      return
    }
    section.value = parsed.data
    section.error = null
  }

  private row(id: string, section: RegisteredSection): SettingsSection {
    return { id, version: section.spec.version, value: section.value, error: section.error }
  }

  private require(id: string): RegisteredSection {
    const section = this.sections.get(id)
    if (section === undefined) throw new ContractError('SETTINGS_UNKNOWN_SECTION', `没有这一节设置:${id}`)
    return section
  }

  private notify(id: string, section: RegisteredSection, keys: readonly string[]): void {
    for (const listener of section.listeners) {
      try {
        listener(section.value, keys)
      } catch (err) {
        this.options.log.warn('settings listener failed', { section: id, err })
      }
    }
    this.options.signals.emit(SETTINGS_CHANGED_SIGNAL, { id, keys })
  }

  private async writeFile(): Promise<void> {
    const text = `${JSON.stringify(this.stored, null, 2)}\n`
    this.lastWrittenText = text
    await this.storage.writeAtomic(this.file, text)
  }

  private serial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task)
    this.queue = run.catch(() => undefined)
    return run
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
      else this.options.log.warn('settings section has no { version, value } shape, ignored', { section: id })
    }
    return out
  }

  private startWatching(): void {
    try {
      this.watcher = watch(path.dirname(this.file), { persistent: false }, (_event, name) => {
        if (name !== null && name !== path.basename(this.file)) return
        this.cancelReload()
        this.cancelReload = this.options.clock.setTimeout(() => { void this.serial(() => this.reload()) }, SETTINGS_RELOAD_DEBOUNCE_MS)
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
    for (const [id, section] of this.sections) {
      const before = section.value
      this.adopt(id, section)
      const keys = changedKeys(before, section.value)
      if (keys.length > 0) this.notify(id, section, keys)
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function issueText(error: z.ZodError): string {
  return error.issues.map((issue) => `${issue.path.join('.') || '(根)'} ${issue.message}`).join(';')
}

function changedKeys(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key])).sort()
}
