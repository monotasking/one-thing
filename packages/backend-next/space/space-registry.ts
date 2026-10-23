import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { z } from 'zod'
import { ContractError } from '@onething/contract/contract-define'
import { DEFAULT_SPACE_ID, SPACE_ID_PATTERN, spaceCardSchema, type SpaceCard } from '@onething/contract/spaces'
import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'
import type { Storage } from '@onething/backend-next/storage'

export const DEFAULT_SPACE_NAME = '默认空间'

export interface SpaceContent {
  readonly name: string
  open?(spaceId: string): Promise<void>
  copy?(fromSpaceId: string, toSpaceId: string): Promise<void>
  remove(spaceId: string): Promise<void>
}

export interface CreateSpaceInput {
  readonly name: string
  readonly id?: string
  readonly copyFrom?: string
}

export interface SpacesOptions {
  readonly clock: Clock
  readonly log: Logger
}

type CreateStep = 'copy' | 'open'

const SPACES_FILE_VERSION = 1
const FILES_STEP = 'files'

const spacesFileSchema = z.object({ version: z.literal(SPACES_FILE_VERSION), spaces: z.array(spaceCardSchema) })

export class Spaces {
  private spaces: readonly SpaceCard[]
  private readonly contents: SpaceContent[] = []
  private readonly deletions = new Map<string, Promise<void>>()
  private queue: Promise<unknown> = Promise.resolve()

  private constructor(private readonly storage: Storage, private readonly options: SpacesOptions, spaces: readonly SpaceCard[]) {
    this.spaces = spaces
  }

  static async open(storage: Storage, options: SpacesOptions): Promise<Spaces> {
    const file = storage.pathOf('spaces.json')
    const stored = await storage.readJson<unknown>(file)
    const parsed = stored === null ? null : spacesFileSchema.safeParse(stored)
    if (parsed !== null && !parsed.success) throw new Error(`空间清单 ${file} 不合形状:${parsed.error.message}`)
    const spaces = parsed?.data.spaces ?? []
    const registry = new Spaces(storage, options, [...spaces].sort(spaceOrder))
    if (!spaces.some((space) => space.id === DEFAULT_SPACE_ID)) {
      await registry.commit([{ id: DEFAULT_SPACE_ID, name: DEFAULT_SPACE_NAME, createdAt: options.clock.now(), copiedFrom: null, deleting: false }, ...spaces])
    }
    return registry
  }

  registerContent(content: SpaceContent): void {
    if (this.contents.some((registered) => registered.name === content.name)) throw new Error(`空间内容重复登记:${content.name}`)
    this.contents.push(content)
  }

  async start(): Promise<void> {
    await this.serial(async () => {
      for (const name of await this.leftoverDirs()) {
        await fs.rm(this.dirOf(name), { recursive: true, force: true })
        this.options.log.info('leftover space dir removed', { name })
      }
      for (const space of this.spaces) {
        if (space.deleting) continue
        for (const content of this.contents) await content.open?.(space.id)
      }
    })
  }

  list(): readonly SpaceCard[] {
    return this.spaces
  }

  get(spaceId: string): SpaceCard | null {
    return this.spaces.find((space) => space.id === spaceId) ?? null
  }

  requireLive(spaceId: string): void {
    if (this.require(spaceId).deleting) throw new ContractError('SPACE_DELETING', `空间 ${spaceId} 正在删(或上次没删完):不能往里建会话、不能改名、不能拿来复制;再删一次接着删`)
  }

  resolveLive(spaceId: string | undefined): string {
    const id = spaceId ?? DEFAULT_SPACE_ID
    this.requireLive(id)
    return id
  }

  create(input: CreateSpaceInput): Promise<SpaceCard> {
    return this.serial(async () => {
      const id = input.id ?? randomUUID()
      if (!SPACE_ID_PATTERN.test(id)) throw new ContractError('SPACE_ID_INVALID', `空间 id 只能是 1–128 个字母、数字、_ 或 -(收到的是 ${JSON.stringify(id)});不给 id 就由后端生成`)
      const name = requireName(input.name)
      if (this.get(id) !== null) throw new ContractError('SPACE_EXISTS', `空间 ${id} 已经有了;不给 id 就由后端生成`)
      const { copyFrom } = input
      if (copyFrom !== undefined) this.requireLive(copyFrom)
      await fs.rm(this.dirOf(id), { recursive: true, force: true })
      if (copyFrom !== undefined) {
        for (const content of this.contents) await this.createStep(id, content, 'copy', () => content.copy?.(copyFrom, id))
      }
      for (const content of this.contents) await this.createStep(id, content, 'open', () => content.open?.(id))
      const space: SpaceCard = { id, name, createdAt: this.options.clock.now(), copiedFrom: copyFrom ?? null, deleting: false }
      await this.commit([...this.spaces, space])
      return space
    })
  }

  rename(spaceId: string, name: string): Promise<SpaceCard> {
    return this.serial(async () => {
      this.requireLive(spaceId)
      const trimmed = requireName(name)
      const space = this.require(spaceId)
      if (space.name === trimmed) return space
      const renamed: SpaceCard = { ...space, name: trimmed }
      await this.commit(this.spaces.map((s) => (s.id === spaceId ? renamed : s)))
      return renamed
    })
  }

  delete(spaceId: string): Promise<void> {
    const running = this.deletions.get(spaceId)
    if (running !== undefined) return running
    const deletion = this.deleteNow(spaceId).finally(() => { this.deletions.delete(spaceId) })
    this.deletions.set(spaceId, deletion)
    return deletion
  }

  private async deleteNow(spaceId: string): Promise<void> {
    await this.serial(async () => {
      if (spaceId === DEFAULT_SPACE_ID) throw new ContractError('DEFAULT_SPACE_UNDELETABLE', `缺省空间 ${DEFAULT_SPACE_ID} 不能删(能改名)`)
      const space = this.require(spaceId)
      if (!space.deleting) await this.commit(this.spaces.map((s) => (s.id === spaceId ? { ...s, deleting: true } : s)))
    })
    for (const content of [...this.contents].reverse()) {
      try {
        await content.remove(spaceId)
      } catch (err) {
        throw this.deleteIncomplete(spaceId, content.name, err)
      }
    }
    try {
      await fs.rm(this.dirOf(spaceId), { recursive: true, force: true })
    } catch (err) {
      throw this.deleteIncomplete(spaceId, FILES_STEP, err)
    }
    await this.serial(() => this.commit(this.spaces.filter((s) => s.id !== spaceId)))
  }

  async close(): Promise<void> {
    await Promise.allSettled([...this.deletions.values()])
    await this.queue
  }

  private async createStep(spaceId: string, content: SpaceContent, step: CreateStep, run: () => Promise<void> | undefined): Promise<void> {
    try {
      await run()
    } catch (err) {
      const reason = reasonOf(err)
      this.options.log.warn('space create failed', { spaceId, content: content.name, step, err })
      await this.clear(spaceId).catch((clearErr: unknown) => { this.options.log.warn('space create cleanup failed', { spaceId, err: clearErr }) })
      throw new ContractError('SPACE_CREATE_FAILED', `空间 ${spaceId} 没建成:${content.name} 的 ${step} 这一步失败(${reason});清单里没有它,留下的已清掉,可以再建`, { content: content.name, step, reason })
    }
  }

  private async clear(spaceId: string): Promise<void> {
    for (const content of [...this.contents].reverse()) await content.remove(spaceId)
    await fs.rm(this.dirOf(spaceId), { recursive: true, force: true })
  }

  private deleteIncomplete(spaceId: string, step: string, err: unknown): ContractError {
    const reason = reasonOf(err)
    this.options.log.warn('space delete incomplete', { spaceId, step, err })
    return new ContractError('SPACE_DELETE_INCOMPLETE', `空间 ${spaceId} 没删完:${step} 这一步失败(${reason});空间留在清单里标着 deleting,再删一次接着删`, { step, reason })
  }

  private async leftoverDirs(): Promise<string[]> {
    try {
      return (await fs.readdir(this.storage.pathOf('spaces'))).filter((name) => this.get(name) === null)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw err
    }
  }

  private dirOf(spaceId: string): string {
    return this.storage.pathOf('spaces', spaceId)
  }

  private require(spaceId: string): SpaceCard {
    const space = this.get(spaceId)
    if (space === null) throw new ContractError('SPACE_NOT_FOUND', `空间清单里没有这个空间:${spaceId}`)
    return space
  }

  private async commit(next: readonly SpaceCard[]): Promise<void> {
    const ordered = [...next].sort(spaceOrder)
    await this.storage.writeJson(this.storage.pathOf('spaces.json'), { version: SPACES_FILE_VERSION, spaces: ordered })
    this.spaces = ordered
  }

  private serial<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task)
    this.queue = next.catch(() => undefined)
    return next
  }
}

function spaceOrder(a: SpaceCard, b: SpaceCard): number {
  const rank = (space: SpaceCard): number => (space.id === DEFAULT_SPACE_ID ? 0 : 1)
  return rank(a) - rank(b) || a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

function requireName(name: string): string {
  const trimmed = name.trim()
  if (trimmed.length === 0) throw new ContractError('SPACE_NAME_EMPTY', '空间名字去掉首尾空白后是空的')
  return trimmed
}

function reasonOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
