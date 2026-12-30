import { ContractError } from '@onething/contract/contract-define'
import type { ExtensionSettingsSpec } from '@onething/contract/extension-manifest'
import type { SettingsScope, SettingsSection } from '@onething/contract/settings'
import { DEFAULT_SPACE_ID } from '@onething/contract/spaces'
import { z } from 'zod'
import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'
import type { SignalBus } from '@onething/backend-next/signal'
import type { Storage } from '@onething/backend-next/storage'
import { SettingsDocument, isRecord } from './settings-document.js'

export const SETTINGS_SECTION_LIMIT_BYTES = 64 * 1024
export const SETTINGS_CHANGED_SIGNAL = 'settings.changed'

export type SettingsListener = (value: Record<string, unknown>, keys: readonly string[], spaceId: string | null) => void

type Slot = string | null

interface SectionValue {
  readonly value: Record<string, unknown>
  readonly error: string | null
}

interface RegisteredSection {
  readonly spec: ExtensionSettingsSpec
  readonly scope: SettingsScope
  readonly defaults: Record<string, unknown>
  readonly values: Map<Slot, SectionValue>
  readonly listeners: Set<SettingsListener>
}

export interface SettingsOptions {
  readonly clock: Clock
  readonly log: Logger
  readonly signals: SignalBus
}

export class Settings {
  private readonly sections = new Map<string, RegisteredSection>()
  private readonly root: SettingsDocument
  private readonly spaceDocuments = new Map<string, SettingsDocument>()

  private constructor(private readonly storage: Storage, private readonly options: SettingsOptions) {
    this.root = this.document(storage.pathOf('settings.json'), DEFAULT_SPACE_ID)
  }

  static async open(storage: Storage, options: SettingsOptions): Promise<Settings> {
    const settings = new Settings(storage, options)
    await settings.root.load()
    return settings
  }

  register(id: string, spec: ExtensionSettingsSpec): () => void {
    if (this.sections.has(id)) throw new Error(`设置节重复登记:${id}`)
    const defaults = spec.schema.safeParse({})
    if (!defaults.success || !isRecord(defaults.data)) throw new Error(`扩展 ${id} 的设置 schema 必须对空对象 {} 给出缺省值(每个字段带 default 或 optional)`)
    const section: RegisteredSection = { spec, scope: spec.scope ?? 'global', defaults: defaults.data, values: new Map(), listeners: new Set() }
    this.sections.set(id, section)
    if (section.scope === 'global') {
      this.adopt(id, section, null)
    } else {
      for (const spaceId of [DEFAULT_SPACE_ID, ...this.spaceDocuments.keys()]) this.adopt(id, section, spaceId)
    }
    return () => { if (this.sections.get(id) === section) this.sections.delete(id) }
  }

  isSpaceOpen(spaceId: string): boolean {
    return spaceId === DEFAULT_SPACE_ID || this.spaceDocuments.has(spaceId)
  }

  scopeOf(id: string): SettingsScope {
    return this.require(id).scope
  }

  get<T extends Record<string, unknown>>(id: string, spaceId?: string): T {
    const section = this.require(id)
    return this.current(section, this.slotOf(id, section, spaceId)).value as T
  }

  list(spaceId: string = DEFAULT_SPACE_ID): SettingsSection[] {
    return [...this.sections.entries()].map(([id, section]) => this.row(id, section, this.slotOf(id, section, spaceId)))
  }

  describe(id: string, spaceId: string = DEFAULT_SPACE_ID): SettingsSection & { schema: Record<string, unknown> } {
    const section = this.require(id)
    return { ...this.row(id, section, this.slotOf(id, section, spaceId)), schema: z.toJSONSchema(section.spec.schema) as Record<string, unknown> }
  }

  async patch(id: string, patch: Record<string, unknown>, spaceId?: string): Promise<SettingsSection> {
    const section = this.require(id)
    const slot = this.slotOf(id, section, spaceId)
    const document = this.documentOf(slot)
    return document.serial(async () => {
      const before = this.current(section, slot).value
      const parsed = section.spec.schema.safeParse({ ...before, ...patch })
      if (!parsed.success || !isRecord(parsed.data)) throw new ContractError('SETTINGS_INVALID', `设置 ${id} 改完不合 schema:${parsed.success ? '不是对象' : issueText(parsed.error)}`)
      const bytes = Buffer.byteLength(JSON.stringify(parsed.data))
      if (bytes > SETTINGS_SECTION_LIMIT_BYTES) throw new ContractError('SETTINGS_TOO_LARGE', `设置 ${id} 有 ${bytes} 字节,超过 ${SETTINGS_SECTION_LIMIT_BYTES}:设置只放偏好,目录类数据走扩展存储`)
      const keys = changedKeys(before, parsed.data)
      section.values.set(slot, { value: parsed.data, error: null })
      await document.put(id, { version: section.spec.version, value: parsed.data })
      if (keys.length > 0) this.notify(id, section, slot, keys)
      return this.row(id, section, slot)
    })
  }

  onChange(id: string, listener: SettingsListener): () => void {
    const section = this.require(id)
    section.listeners.add(listener)
    return () => { section.listeners.delete(listener) }
  }

  async openSpace(spaceId: string): Promise<void> {
    if (spaceId === DEFAULT_SPACE_ID || this.spaceDocuments.has(spaceId)) return
    const document = this.document(this.storage.pathOf('spaces', spaceId, 'settings.json'), spaceId)
    await document.load()
    this.spaceDocuments.set(spaceId, document)
    this.warnGlobalSectionsIn(document)
    for (const [id, section] of this.sections) {
      if (section.scope === 'space') this.adopt(id, section, spaceId)
    }
  }

  async copySpace(fromSpaceId: string, toSpaceId: string): Promise<void> {
    const from = this.documentOf(fromSpaceId)
    const stored = await from.serial(async () => from.sections())
    const copied = Object.fromEntries(Object.entries(stored).filter(([id]) => this.sections.get(id)?.scope === 'space'))
    if (Object.keys(copied).length === 0) return
    await this.storage.writeJson(this.storage.pathOf('spaces', toSpaceId, 'settings.json'), copied)
  }

  async closeSpace(spaceId: string): Promise<void> {
    const document = this.spaceDocuments.get(spaceId)
    if (document === undefined) return
    this.spaceDocuments.delete(spaceId)
    for (const section of this.sections.values()) section.values.delete(spaceId)
    await document.close()
  }

  async close(): Promise<void> {
    await Promise.all([this.root, ...this.spaceDocuments.values()].map((document) => document.close()))
  }

  private document(file: string, spaceId: string): SettingsDocument {
    const document: SettingsDocument = new SettingsDocument(file, {
      storage: this.storage, clock: this.options.clock, log: this.options.log, reloaded: () => { this.reloaded(document, spaceId) },
    })
    return document
  }

  private slotOf(id: string, section: RegisteredSection, spaceId: string | undefined): Slot {
    if (section.scope === 'global') return null
    if (spaceId === undefined) throw new Error(`设置节 ${id} 按空间分(scope space),读写要给 spaceId`)
    return spaceId
  }

  private documentOf(slot: Slot): SettingsDocument {
    if (slot === null || slot === DEFAULT_SPACE_ID) return this.root
    const document = this.spaceDocuments.get(slot)
    if (document === undefined) throw new ContractError('SPACE_NOT_FOUND', `空间 ${slot} 的设置没有打开:它不在空间清单里,或正在删`)
    return document
  }

  private current(section: RegisteredSection, slot: Slot): SectionValue {
    this.documentOf(slot)
    const current = section.values.get(slot)
    if (current === undefined) throw new Error(`设置节在 ${slot ?? '全局'} 没有值:登记或打开空间时没有采纳`)
    return current
  }

  private adopt(id: string, section: RegisteredSection, slot: Slot): void {
    const document = this.documentOf(slot)
    const stored = document.sections()[id]
    if (stored === undefined) {
      section.values.set(slot, { value: section.defaults, error: null })
      return
    }
    let value = stored.value
    if (stored.version !== section.spec.version) {
      if (section.spec.migrate === undefined || stored.version > section.spec.version) {
        section.values.set(slot, { value: section.defaults, error: `文件里是版本 ${stored.version},schema 是版本 ${section.spec.version},没有迁移函数;用缺省值,文件没动` })
        return
      }
      value = section.spec.migrate(value, stored.version)
      const migrated = { version: section.spec.version, value }
      void document.serial(() => document.put(id, migrated))
    }
    const parsed = section.spec.schema.safeParse(value)
    if (!parsed.success || !isRecord(parsed.data)) {
      section.values.set(slot, { value: section.defaults, error: `文件里这一节不合 schema:${parsed.success ? '不是对象' : issueText(parsed.error)};用缺省值,文件没动` })
      return
    }
    section.values.set(slot, { value: parsed.data, error: null })
  }

  private reloaded(document: SettingsDocument, spaceId: string): void {
    if (document !== this.root && this.spaceDocuments.get(spaceId) !== document) return
    if (document !== this.root) this.warnGlobalSectionsIn(document)
    for (const [id, section] of this.sections) {
      if (section.scope === 'global' && document !== this.root) continue
      const slot = section.scope === 'global' ? null : spaceId
      const before = this.current(section, slot).value
      this.adopt(id, section, slot)
      const keys = changedKeys(before, this.current(section, slot).value)
      if (keys.length > 0) this.notify(id, section, slot, keys)
    }
  }

  private warnGlobalSectionsIn(document: SettingsDocument): void {
    for (const id of Object.keys(document.sections())) {
      if (this.sections.get(id)?.scope === 'global') this.options.log.warn('global settings section in a space settings file, ignored', { file: document.file, section: id })
    }
  }

  private row(id: string, section: RegisteredSection, slot: Slot): SettingsSection {
    const { value, error } = this.current(section, slot)
    return { id, version: section.spec.version, value, error, scope: section.scope, spaceId: slot }
  }

  private require(id: string): RegisteredSection {
    const section = this.sections.get(id)
    if (section === undefined) throw new ContractError('SETTINGS_UNKNOWN_SECTION', `没有这一节设置:${id}`)
    return section
  }

  private notify(id: string, section: RegisteredSection, slot: Slot, keys: readonly string[]): void {
    const { value } = this.current(section, slot)
    for (const listener of section.listeners) {
      try {
        listener(value, keys, slot)
      } catch (err) {
        this.options.log.warn('settings listener failed', { section: id, spaceId: slot, err })
      }
    }
    this.options.signals.emit(SETTINGS_CHANGED_SIGNAL, { id, keys, spaceId: slot })
  }
}

function issueText(error: z.ZodError): string {
  return error.issues.map((issue) => `${issue.path.join('.') || '(根)'} ${issue.message}`).join(';')
}

function changedKeys(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key])).sort()
}
