import path from 'node:path'
import { ContractError } from '@onething/contract/contract-define'
import type { SessionCard } from '@onething/contract/session'
import type { WorkspaceCodingDir } from '@onething/contract/workspace'
import type { ExtensionApi } from '@onething/backend-next/extension'

export const CODING_DIRS_FILE = 'coding-dirs.json'

export interface CodingDirsFile {
  readonly added: readonly { readonly path: string; readonly addedAt: number }[]
  readonly hidden: readonly { readonly path: string; readonly sessions: readonly string[] }[]
}

const NO_CODING_DIRS: CodingDirsFile = { added: [], hidden: [] }

export function codingDirsOf(file: CodingDirsFile, sessions: readonly SessionCard[]): WorkspaceCodingDir[] {
  const byDir = sessionsByDir(sessions)
  const added = new Map(file.added.map((entry) => [entry.path, entry.addedAt]))
  const hidden = new Map(file.hidden.map((entry) => [entry.path, new Set(entry.sessions)]))
  const items: WorkspaceCodingDir[] = []
  for (const dir of new Set([...added.keys(), ...byDir.keys()])) {
    const cards = byDir.get(dir) ?? []
    const addedAt = added.get(dir) ?? null
    const seen = hidden.get(dir)
    if (addedAt === null && seen !== undefined && cards.every((card) => seen.has(card.id))) continue
    const activeAt = Math.max(addedAt ?? 0, ...cards.map((card) => card.updatedAt ?? card.createdAt ?? 0))
    items.push({ path: dir, addedAt, sessions: cards.length, activeAt })
  }
  return items.sort((a, b) => b.activeAt - a.activeAt || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

function sessionsByDir(sessions: readonly SessionCard[]): Map<string, SessionCard[]> {
  const byDir = new Map<string, SessionCard[]>()
  for (const card of sessions) {
    if (card.workdir === null || card.archived || card.parentSessionId !== null || (card.kind !== 'coding' && card.kind !== 'project')) continue
    const dir = path.resolve(card.workdir)
    byDir.set(dir, [...(byDir.get(dir) ?? []), card])
  }
  return byDir
}

function absoluteDir(input: string): string {
  if (!path.isAbsolute(input)) throw new ContractError('DIR_NOT_ABSOLUTE', `目录 ${input} 不是绝对路径;~ 与相对路径由客户端自己解析后再发`, { path: input })
  return path.resolve(input)
}

export class WorkspaceCodingDirs {
  private readonly writing = new Map<string, Promise<unknown>>()

  constructor(private readonly api: ExtensionApi) {}

  async list(spaceId: string): Promise<WorkspaceCodingDir[]> {
    const file = await this.read(spaceId)
    return codingDirsOf(file, await this.api.sessions.list({ spaceId }))
  }

  async add(spaceId: string, input: string): Promise<WorkspaceCodingDir[]> {
    const dir = await this.addable(input)
    return this.exclusively(spaceId, async () => {
      const file = await this.read(spaceId)
      const next: CodingDirsFile = {
        added: file.added.some((entry) => entry.path === dir) ? file.added : [...file.added, { path: dir, addedAt: this.api.clock.now() }],
        hidden: file.hidden.filter((entry) => entry.path !== dir),
      }
      await this.write(spaceId, file, next)
      return codingDirsOf(next, await this.api.sessions.list({ spaceId }))
    })
  }

  remove(spaceId: string, input: string): Promise<WorkspaceCodingDir[]> {
    const dir = absoluteDir(input)
    return this.exclusively(spaceId, async () => {
      const file = await this.read(spaceId)
      const sessions = await this.api.sessions.list({ spaceId })
      const here = (sessionsByDir(sessions).get(dir) ?? []).map((card) => card.id)
      const next: CodingDirsFile = {
        added: file.added.filter((entry) => entry.path !== dir),
        hidden: [...file.hidden.filter((entry) => entry.path !== dir), ...(here.length === 0 ? [] : [{ path: dir, sessions: here }])],
      }
      await this.write(spaceId, file, next)
      return codingDirsOf(next, sessions)
    })
  }

  private async addable(input: string): Promise<string> {
    const dir = absoluteDir(input)
    const stat = await this.api.files.stat(dir)
    const real = await this.api.files.realpath(dir)
    if (stat === null || stat.kind !== 'directory' || real === null) throw new ContractError('DIR_NOT_FOUND', `目录 ${dir} 不存在,或那不是目录`, { path: dir })
    if ((await this.api.permissions.sensitiveAreas()).covers(real)) throw new ContractError('DIR_SENSITIVE', `目录 ${dir}(解开链接是 ${real})在权限表的敏感区里,不进编程目录清单`, { path: dir })
    return dir
  }

  private async read(spaceId: string): Promise<CodingDirsFile> {
    return (await this.api.storage.in(spaceId).readJson<CodingDirsFile>('truth', CODING_DIRS_FILE)) ?? NO_CODING_DIRS
  }

  private async write(spaceId: string, before: CodingDirsFile, next: CodingDirsFile): Promise<void> {
    if (JSON.stringify(before) !== JSON.stringify(next)) await this.api.storage.in(spaceId).writeJson('truth', CODING_DIRS_FILE, next)
  }

  private exclusively<T>(spaceId: string, task: () => Promise<T>): Promise<T> {
    const next = (this.writing.get(spaceId) ?? Promise.resolve()).then(task)
    this.writing.set(spaceId, next.catch(() => undefined))
    return next
  }
}
