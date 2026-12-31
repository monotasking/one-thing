import { z } from 'zod'
import { extensionSecretSchema } from '@onething/contract/extension-manifest'
import { manifestOnWireSchema } from '@onething/contract/extension-protocol'
import type { AnswerStage } from '@onething/contract/stages'
import type { ExtensionApi } from '@onething/backend-next/extension'

const BOOK_FILE = 'enabled.json'

const stoppedSchema = z.object({ fingerprint: z.string().nullable(), reason: z.string(), yielded: z.boolean().optional() })
const recordSchema = z.object({ stopped: stoppedSchema.nullable(), mayTakeOver: z.array(z.string()).default([]), mayReplace: z.array(z.string()).default([]) })
const faceSchema = z.object({ name: z.string(), description: z.string(), secrets: z.array(extensionSecretSchema), resting: z.object({ version: z.string(), manifest: manifestOnWireSchema }).optional() })
const bookSchema = z.object({ version: z.literal(1), enabled: z.record(z.string(), recordSchema), faces: z.record(z.string(), faceSchema).default({}) })

export type Stopped = z.infer<typeof stoppedSchema>

export type Face = z.infer<typeof faceSchema>

export interface Permitted {
  readonly stages: readonly AnswerStage[]
  readonly replaces: readonly string[]
}

type EnabledRecord = z.infer<typeof recordSchema>

export class EnabledBook {
  private readonly faces = new Map<string, Face>()
  private readonly records = new Map<string, EnabledRecord>()
  private readonly seats = new Map<string, number>()
  private lastSeat = 0

  constructor(private readonly api: Pick<ExtensionApi, 'storage' | 'log'>) {}

  async read(): Promise<void> {
    const parsed = bookSchema.nullable().safeParse(await this.api.storage.readJson('truth', BOOK_FILE))
    if (!parsed.success) {
      this.api.log.warn('enabled extensions record is malformed, nothing is enabled', { file: BOOK_FILE })
      return
    }
    for (const [id, record] of Object.entries(parsed.data?.enabled ?? {})) this.keep(id, record)
    for (const [id, face] of Object.entries(parsed.data?.faces ?? {})) this.faces.set(id, face)
  }

  known(): string[] {
    return [...new Set([...this.records.keys(), ...this.faces.keys()])]
  }

  faceOf(id: string): Face | null {
    return this.faces.get(id) ?? null
  }

  async meet(id: string, face: Face): Promise<void> {
    this.faces.set(id, face)
    await this.write()
  }

  async erase(id: string): Promise<void> {
    if (this.faces.delete(id)) await this.write()
  }

  ids(): string[] {
    return [...this.records.keys()]
  }

  has(id: string): boolean {
    return this.records.has(id)
  }

  stoppedOf(id: string): Stopped | null {
    return this.records.get(id)?.stopped ?? null
  }

  async put(id: string, stopped: Stopped | null): Promise<void> {
    this.keep(id, { mayTakeOver: [], mayReplace: [], ...this.records.get(id), stopped })
    await this.write()
  }

  mayTakeOver(id: string, stage: AnswerStage): boolean {
    return this.records.get(id)?.mayTakeOver.includes(stage) === true
  }

  mayReplace(id: string, target: string): boolean {
    return this.records.get(id)?.mayReplace.includes(target) === true
  }

  async allow(id: string, { stages, replaces }: Permitted): Promise<void> {
    const record = this.records.get(id)
    if (record === undefined) return
    this.keep(id, { ...record, mayTakeOver: [...new Set([...record.mayTakeOver, ...stages])], mayReplace: [...new Set([...record.mayReplace, ...replaces])] })
    await this.write()
  }

  async remove(id: string): Promise<void> {
    this.seats.delete(id)
    if (this.records.delete(id)) await this.write()
  }

  seatOf(id: string): number {
    return this.seats.get(id) ?? this.lastSeat + 1
  }

  private keep(id: string, record: EnabledRecord): void {
    this.records.set(id, record)
    if (!this.seats.has(id)) this.seats.set(id, ++this.lastSeat)
  }

  private async write(): Promise<void> {
    await this.api.storage.writeJson('truth', BOOK_FILE, { version: 1, enabled: Object.fromEntries(this.records), faces: Object.fromEntries(this.faces) })
  }
}
