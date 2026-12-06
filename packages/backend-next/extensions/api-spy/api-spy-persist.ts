import { apiSpyCaptureSchema, type ApiSpyCapture } from '@onething/contract/api-spy'
import type { ExtensionStorageSpace } from '@onething/backend-next/extension'
import type { CaptureStore } from './api-spy-capture.js'

/** 抓包落在扩展自己的 derived 存储里(全局一份,不按空间分)。 */
export const API_SPY_CAPTURES_FILE = 'captures.json'
export const API_SPY_CAPTURES_VERSION = 1

export interface PersistLogger {
  warn(msg: string, fields?: Record<string, unknown>): void
}

interface CapturesFile {
  readonly version: number
  readonly captures: readonly ApiSpyCapture[]
}

/** 盘上那一份 → 能用的抓包。版本不对、形状不对、单条坏掉的都跳过,不挡启动。 */
export function capturesOf(value: unknown): ApiSpyCapture[] {
  if (!isRecord(value) || value.version !== API_SPY_CAPTURES_VERSION || !Array.isArray(value.captures)) return []
  const captures: ApiSpyCapture[] = []
  const seen = new Set<string>()
  for (const raw of value.captures) {
    const parsed = apiSpyCaptureSchema.safeParse(raw)
    if (!parsed.success || seen.has(parsed.data.id)) continue
    seen.add(parsed.data.id)
    captures.push(parsed.data)
  }
  return captures
}

/**
 * 落盘器:把「最新的整份快照」写到盘上。
 *
 * 写是**合并**的 —— 正在写的时候又来了几条,只把标记立起来;这一轮写完再看标记,
 * 有就再写一份最新的。抓包是高频的,不能一条一个写,也不能丢最后一条(关停时 `close`
 * 会再冲一次)。写失败只记一行 warn:这是观测数据,不挡抓包。
 */
export class CapturePersister {
  private dirty = false
  private running: Promise<void> | null = null
  private closed = false

  constructor(
    private readonly store: CaptureStore,
    private readonly storage: ExtensionStorageSpace,
    private readonly log: PersistLogger,
  ) {}

  request(): void {
    if (this.closed) return
    this.dirty = true
    this.start()
  }

  /** 等此刻这一轮(以及它之后补的那一轮)写完。 */
  async flush(): Promise<void> {
    if (this.closed) return
    this.dirty = true
    this.start()
    await this.running
  }

  async close(): Promise<void> {
    await this.flush()
    this.closed = true
  }

  private start(): void {
    if (this.running !== null) return
    this.running = this.loop()
      .catch((err: unknown) => { this.log.warn('api spy persist failed', { err }) })
      .finally(() => { this.running = null })
  }

  private async loop(): Promise<void> {
    while (this.dirty) {
      this.dirty = false
      const file: CapturesFile = { version: API_SPY_CAPTURES_VERSION, captures: this.store.all() }
      try {
        await this.storage.writeJson('derived', API_SPY_CAPTURES_FILE, file)
      } catch (err) {
        this.log.warn('api spy persist failed', { err })
      }
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
