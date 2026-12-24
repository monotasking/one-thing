import type { ContractClient } from '@onething/client-next/client-next-client'
import {
  gitContract,
  type GitContract,
  type GitOriginal,
  type GitStatus,
  type GitStatusEntry,
} from '@onething/contract/git'
import { workspaceContract, type WorkspaceContract } from '@onething/contract/workspace'
import { t } from '../../i18n'
import type { MessageKey } from '../../i18n'
import type { ChangesBackend } from '../changes-backend'
import type { SidebarCard } from '../sessions-sidebar'
import type { GitChangedFile, GitFileStatus, GitFileText, GitFileView, GitStatusView } from '../changes-source'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'


export type NextChangesFeed = Pick<NextStream, 'onSignal' | 'onReady'>

export interface NextChangesDeps {
  readonly git: () => Promise<ContractClient<GitContract>>
  readonly workspace: () => Promise<ContractClient<WorkspaceContract>>
  readonly stream: () => NextChangesFeed
  readonly sessionFor: (workdir: string) => Promise<string | undefined>
}

export async function sessionForWorkdir(workdir: string): Promise<string | undefined> {
  const [{ useSessionsSource }, { useExposeStore }, { sessionSidebar }] = await Promise.all([
    import('../sessions-source'),
    import('../../expose/store'),
    import('../sessions-sidebar'),
  ])
  const sessions = useSessionsSource.getState().sessions
  const env = useExposeStore.getState().envSessionId
  if (env && sessions.find((session) => session.id === env)?.projectId === workdir) return env
  return sessions.find((session) => session.projectId === workdir)?.id ?? sidebarSessionFor(sessionSidebar()?.store.getState().cards, workdir)
}

export function sidebarSessionFor(cards: ReadonlyMap<string, SidebarCard> | undefined, workdir: string): string | undefined {
  if (!cards) return undefined
  for (const card of cards.values()) if (card.workdir === workdir) return card.id
  return undefined
}

const DEFAULT_DEPS: NextChangesDeps = {
  git: () => nextApi(gitContract),
  workspace: () => nextApi(workspaceContract),
  stream: nextStream,
  sessionFor: sessionForWorkdir,
}

const PLAIN_ERRORS: Partial<Record<string, MessageKey>> = {
  GIT_UNAVAILABLE: 'diff.gitUnavailable',
  WORKDIR_NOT_FOUND: 'diff.workdirGone',
  SESSION_NOT_FOUND: 'diff.noSession',
}

function codeOf(error: unknown): unknown {
  return (error as { code?: unknown } | null)?.code
}

function plainError(error: unknown): Error {
  const code = codeOf(error)
  const key = typeof code === 'string' ? PLAIN_ERRORS[code] : undefined
  if (key) return new Error(t(key))
  return error instanceof Error ? error : new Error(String(error))
}

function inScope(path: string, scope: string): boolean {
  return scope === '' || path === scope || path.startsWith(`${scope}/`)
}

export function changedFileOf(entry: GitStatusEntry): GitChangedFile {
  const status: GitFileStatus = entry.conflict ? 'conflicted' : entry.untracked ? 'untracked' : (entry.staged ?? entry.unstaged ?? 'modified')
  return {
    path: entry.path,
    status,
    staged: entry.conflict !== null || entry.staged !== null,
    unstaged: entry.conflict !== null || entry.untracked || entry.unstaged !== null,
    ...(entry.from ? { oldPath: entry.from } : {}),
  }
}

export function statusViewOf(status: GitStatus): GitStatusView {
  return {
    repo: true,
    root: status.root,
    scope: status.workdir,
    ...(status.branch.head ? { branch: status.branch.head } : {}),
    ...(status.branch.oid ? { head: status.branch.oid.slice(0, 7) } : {}),
    files: status.entries.filter((entry) => inScope(entry.path, status.workdir)).map(changedFileOf),
  }
}

function workdirPathOf(status: GitStatus, path: string): string {
  if (status.workdir === '') return path
  if (path.startsWith(`${status.workdir}/`)) return path.slice(status.workdir.length + 1)
  return `${status.root}/${path}`
}

function wholeLines(text: string, truncated: boolean): string {
  if (!truncated) return text
  const end = text.lastIndexOf('\n')
  return end < 0 ? '' : text.slice(0, end + 1)
}

export function headTextOf(original: GitOriginal): GitFileText | null {
  if (!original.exists) return null
  if (original.binary || original.text === null) return { text: '', binary: true, truncated: false, bytes: original.bytes }
  return { text: wholeLines(original.text, original.truncated), binary: false, truncated: original.truncated, bytes: original.bytes }
}

export class NextChangesBackend implements ChangesBackend {
  readonly #deps: NextChangesDeps
  readonly #lastStatus = new Map<string, GitStatus>()

  constructor(deps: Partial<NextChangesDeps> = {}) {
    this.#deps = { ...DEFAULT_DEPS, ...deps }
  }

  async status(root: string): Promise<GitStatusView> {
    const sessionId = await this.#session(root)
    try {
      const status = await (await this.#deps.git()).queries.status({ sessionId, refresh: true })
      this.#lastStatus.set(root, status)
      return statusViewOf(status)
    } catch (error) {
      if (codeOf(error) === 'NOT_A_REPO') return { repo: false }
      throw plainError(error)
    }
  }

  async file(root: string, path: string): Promise<GitFileView> {
    const sessionId = await this.#session(root)
    try {
      const git = await this.#deps.git()
      const status = this.#lastStatus.get(root) ?? (await git.queries.status({ sessionId }))
      const from = status.entries.find((entry) => entry.path === path)?.from ?? path
      const [head, work] = await Promise.all([
        git.queries.original({ sessionId, path: from, version: 'head' }).then(headTextOf),
        this.#workText(sessionId, workdirPathOf(status, path)),
      ])
      return { path, head, work }
    } catch (error) {
      throw plainError(error)
    }
  }

  watch(onStale: (repoRoot: string | null) => void): () => void {
    const stream = this.#deps.stream()
    const offs = [
      stream.onSignal('git.changed', (payload) => {
        const parsed = gitContract.signals['git.changed'].payload.safeParse(payload)
        if (parsed.success) onStale(parsed.data.root)
      }),
      stream.onReady(({ first }) => {
        if (!first) onStale(null)
      }),
    ]
    return () => {
      for (const off of offs) off()
    }
  }

  async #session(root: string): Promise<string> {
    const sessionId = await this.#deps.sessionFor(root)
    if (!sessionId) throw new Error(t('diff.noSession'))
    return sessionId
  }

  async #workText(sessionId: string, path: string): Promise<GitFileText | null> {
    try {
      const read = await (await this.#deps.workspace()).queries.read({ sessionId, path })
      return { text: wholeLines(read.text, read.truncated), binary: false, truncated: read.truncated, bytes: read.bytes }
    } catch (error) {
      const code = codeOf(error)
      if (code === 'FILE_NOT_FOUND' || code === 'NOT_A_FILE') return null
      if (code === 'NOT_TEXT') return { text: '', binary: true, truncated: false, bytes: 0 }
      throw error
    }
  }
}
