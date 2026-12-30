import { z } from 'zod'
import type { ExtensionApi } from '@onething/backend-next/extension'

const BOOK_FILE = 'enabled.json'

const stoppedSchema = z.object({ fingerprint: z.string().nullable(), reason: z.string() })
const bookSchema = z.object({ version: z.literal(1), enabled: z.record(z.string(), z.object({ stopped: stoppedSchema.nullable() })) })

export type Stopped = z.infer<typeof stoppedSchema>

export class EnabledBook {
  private readonly records = new Map<string, { stopped: Stopped | null }>()

  constructor(private readonly api: Pick<ExtensionApi, 'storage' | 'log'>) {}

  async read(): Promise<void> {
    const parsed = bookSchema.nullable().safeParse(await this.api.storage.readJson('truth', BOOK_FILE))
    if (!parsed.success) {
      this.api.log.warn('enabled extensions record is malformed, nothing is enabled', { file: BOOK_FILE })
      return
    }
    for (const [id, record] of Object.entries(parsed.data?.enabled ?? {})) this.records.set(id, record)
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
    this.records.set(id, { stopped })
    await this.write()
  }

  async remove(id: string): Promise<void> {
    if (this.records.delete(id)) await this.write()
  }

  private async write(): Promise<void> {
    await this.api.storage.writeJson('truth', BOOK_FILE, { version: 1, enabled: Object.fromEntries(this.records) })
  }
}
