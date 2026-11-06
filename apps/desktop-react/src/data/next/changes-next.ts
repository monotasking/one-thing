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

/**
 * **「改动」面的新后端那一套**(S4-d;正本 `docs/design/rewrite-2026-10/git.md`,`desktop-data-layer.md` §2)。
 * 接缝是 `../changes-backend.ts`,由 `changes-source.ts` 经 `chooseBackend` 挑;改动面的组件一个字不改,所以这里把契约
 * `git` 摆成旧的那几个形(`GitStatusView` / `GitFileView`):
 *
 *  · **按会话问**:契约的工作目录按会话定,而改动面一格的键是**工作目录**。这一格交给哪条会话:环境会话的工作目录就是
 *    它就用环境会话,否则会话列表里第一条工作目录是它的,再没有就在新会话列表的全表里找;一条都没有答「没有用这个目录的会话」;
 *  · **status** → 每次都 `refresh: true`(面板问的永远是此刻的盘,与旧后端每读一次跑一次 git 同一个口径;一轮结束时
 *    后端自己已经刷过,再刷一次也只是一次 `git status`)。契约列整个仓库,`workdir` 是会话工作目录相对仓库根的那一段
 *    —— 只留那一段下面的(与旧后端按 pathspec 列同一个口径),`scope` 照实交。一行的状态与旧后端同一条取法:有冲突是
 *    `conflicted`、没跟踪是 `untracked`,否则先看暂存区那一侧、再看工作区那一侧;改名带 `oldPath`。
 *    **新契约的 status 不带行数**(旧后端有 numstat),所以 `add` / `del` / `binary` 与合计 `stat` 一律缺席 —— 缺席就是
 *    不画,不编一个数;
 *  · **file** → 上一次提交那一版是 `original({ version: 'head' })`,盘上那一版是 `workspace.read`(按相对会话工作目录的
 *    路径问 —— 列出来的都在那一段下面;不拼仓库根的绝对路径,那是 git 解开过符号链接的真路径,工作目录可能不是)。改名的按新路径问(与旧后端同一条:长得像新增);那一版里没有 / 盘上没有了 → `null`;
 *    二进制只交 `binary`;截断的截在最后一个完整的行上(半行喂给按行对齐的算法,画出来是一张骗人的表);
 *  · **「旧了」**:信号 `git.changed { root }` 说哪个仓旧了;流断过又接上(`onReady` 的 `first: false`)说全都可能旧了
 *    —— 断线期间的信号不补(契约说 recover `status`,就是再问一次);
 *  · **读不到说人话**:`NOT_A_REPO` 是 `{ repo: false }`(面板的一种状态,不是失败);`GIT_UNAVAILABLE`、
 *    `WORKDIR_NOT_FOUND`、`SESSION_NOT_FOUND` 换成字典里的一句;别的(`GIT_FAILED` 是 git 自己说的第一行)照原话。
 */

/** 这一侧用到的全局流的那几口(测试换一条假的)。 */
export type NextChangesFeed = Pick<NextStream, 'onSignal' | 'onReady'>

export interface NextChangesDeps {
  readonly git: () => Promise<ContractClient<GitContract>>
  readonly workspace: () => Promise<ContractClient<WorkspaceContract>>
  readonly stream: () => NextChangesFeed
  /** 这个工作目录交给哪条会话去问;`undefined` = 没有用它的会话。 */
  readonly sessionFor: (workdir: string) => Promise<string | undefined>
}

/**
 * 缺省的那一问:环境会话优先,再看会话列表,最后看新会话列表的全表。**三只模块都是用到时才取**(动态 import)—— 这只文件经 `changes-source`
 * 很早就被 import,而先于会话列表去求值 `sessions-source` 会撞 `expose/store` 那条 TDZ(判词在 `data/backends.ts`)。
 */
async function sessionForWorkdir(workdir: string): Promise<string | undefined> {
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

/** 换成字典里一句的那几种错误码。 */
const PLAIN_ERRORS: Partial<Record<string, MessageKey>> = {
  GIT_UNAVAILABLE: 'diff.gitUnavailable',
  WORKDIR_NOT_FOUND: 'diff.workdirGone',
  SESSION_NOT_FOUND: 'diff.noSession',
}

function codeOf(error: unknown): unknown {
  return (error as { code?: unknown } | null)?.code
}

/** 一次失败 → 一句话(query 的 `error`)。 */
function plainError(error: unknown): Error {
  const code = codeOf(error)
  const key = typeof code === 'string' ? PLAIN_ERRORS[code] : undefined
  if (key) return new Error(t(key))
  return error instanceof Error ? error : new Error(String(error))
}

/** 仓库根相对的路径在不在 `scope`(会话工作目录相对仓库根的那一段;空串 = 整仓)下面。 */
function inScope(path: string, scope: string): boolean {
  return scope === '' || path === scope || path.startsWith(`${scope}/`)
}

/** 一条 status → 改动列表的一行(取法见文件头)。 */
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

/** 契约的 status → 改动面那一份(只留会话工作目录那一段;行数缺席)。 */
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

/** 仓库根相对的路径 → `workspace.read` 要的那条(相对会话工作目录;不在那一段下面的退回仓库根拼出来的绝对路径)。 */
function workdirPathOf(status: GitStatus, path: string): string {
  if (status.workdir === '') return path
  if (path.startsWith(`${status.workdir}/`)) return path.slice(status.workdir.length + 1)
  return `${status.root}/${path}`
}

/** 截断的文本截在最后一个完整的行上(理由见文件头)。 */
function wholeLines(text: string, truncated: boolean): string {
  if (!truncated) return text
  const end = text.lastIndexOf('\n')
  return end < 0 ? '' : text.slice(0, end + 1)
}

/** `original` → 上一次提交那一版;那一版里没有 = `null`。 */
export function headTextOf(original: GitOriginal): GitFileText | null {
  if (!original.exists) return null
  if (original.binary || original.text === null) return { text: '', binary: true, truncated: false, bytes: original.bytes }
  return { text: wholeLines(original.text, original.truncated), binary: false, truncated: original.truncated, bytes: original.bytes }
}

export class NextChangesBackend implements ChangesBackend {
  readonly #deps: NextChangesDeps
  /** 每个工作目录最近一次读到的 status(`file` 要它的仓库根拼盘上的路径)。 */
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
      const [head, work] = await Promise.all([
        git.queries.original({ sessionId, path, version: 'head' }).then(headTextOf),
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

  /** 盘上那一版:不在了(或不是普通文件)= `null`;不是文本 = 只交 `binary`。 */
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
