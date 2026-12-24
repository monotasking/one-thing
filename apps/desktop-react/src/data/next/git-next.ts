import type { ContractClient } from '@onething/client-next/client-next-client'
import {
  gitContract,
  type GitChangedFile,
  type GitChanges,
  type GitCommit,
  type GitCommitRow,
  type GitContract,
  type GitLog,
  type GitPatch,
  type GitRef,
  type GitRefs,
} from '@onething/contract/git'
import { t } from '../../i18n'
import type { MessageKey } from '../../i18n'
import type { GitBackend, GitLogRequest, GitNewBranch, GitPatchRequest } from '../git-backend'
import type { GitFileText } from '../changes-source'
import { extensionOf } from '../file-icons'
import { headTextOf, sessionForWorkdir } from './changes-next'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'

export type { GitChangedFile, GitChanges, GitCommit, GitCommitRow, GitLog, GitPatch, GitRef, GitRefs }

type GitClient = ContractClient<GitContract>

export interface NextGitDeps {
  readonly git: () => Promise<GitClient>
  readonly stream: () => Pick<NextStream, 'onSignal' | 'onReady'>
  readonly sessionFor: (workdir: string) => Promise<string | undefined>
}

const DEFAULT_DEPS: NextGitDeps = {
  git: () => nextApi(gitContract),
  stream: nextStream,
  sessionFor: sessionForWorkdir,
}

const PLAIN_ERRORS: Partial<Record<string, MessageKey>> = {
  NOT_A_REPO: 'diff.notRepo',
  GIT_UNAVAILABLE: 'diff.gitUnavailable',
  WORKDIR_NOT_FOUND: 'diff.workdirGone',
  SESSION_NOT_FOUND: 'diff.noSession',
  REVISION_NOT_FOUND: 'git.revisionGone',
  INVALID_BRANCH_NAME: 'git.nameInvalid',
}

interface CodedError {
  readonly code?: unknown
  readonly details?: { readonly branch?: unknown; readonly worktree?: unknown; readonly files?: unknown }
}

function plainText(error: CodedError): string | null {
  const { code, details } = error
  if (code === 'BRANCH_EXISTS') return t('git.nameTaken', { name: String(details?.branch ?? '') })
  if (code === 'BRANCH_IN_USE') return t('git.branchInUse', { path: String(details?.worktree ?? '') })
  if (code === 'LOCAL_CHANGES') {
    const files = Array.isArray(details?.files) ? details.files.map(String) : []
    return t('git.localChanges', { files: files.slice(0, 5).join(t('git.listJoin')) })
  }
  const key = typeof code === 'string' ? PLAIN_ERRORS[code] : undefined
  return key ? t(key) : null
}

function plainError(error: unknown): Error {
  const text = plainText((error ?? {}) as CodedError)
  if (text !== null) return new Error(text)
  return error instanceof Error ? error : new Error(String(error))
}

const PICTURE_SUBTYPES: Partial<Record<string, string>> = { jpg: 'jpeg', ico: 'x-icon', tif: 'tiff' }

function pictureMimeOf(path: string): string {
  const extension = extensionOf(path.slice(path.lastIndexOf('/') + 1))
  return `image/${PICTURE_SUBTYPES[extension] ?? extension}`
}

export class NextGitBackend implements GitBackend {
  readonly #deps: NextGitDeps

  constructor(deps: Partial<NextGitDeps> = {}) {
    this.#deps = { ...DEFAULT_DEPS, ...deps }
  }

  refs(workdir: string): Promise<GitRefs | null> {
    return this.#ask(workdir, (git, sessionId) =>
      git.queries.refs({ sessionId }).catch((error: unknown) => {
        if ((error as CodedError | null)?.code === 'NOT_A_REPO') return null
        throw error
      }),
    )
  }

  log(workdir: string, request: GitLogRequest): Promise<GitLog> {
    return this.#ask(workdir, (git, sessionId) => git.queries.log({ sessionId, ...request }))
  }

  authors(workdir: string): Promise<readonly string[]> {
    return this.#ask(workdir, async (git, sessionId) => (await git.queries.authors({ sessionId })).authors)
  }

  commit(workdir: string, oid: string): Promise<GitCommit> {
    return this.#ask(workdir, (git, sessionId) => git.queries.commit({ sessionId, oid }))
  }

  changes(workdir: string, target: string, from?: string): Promise<GitChanges> {
    return this.#ask(workdir, (git, sessionId) => git.queries.changes({ sessionId, target, ...(from ? { from } : {}) }))
  }

  patch(workdir: string, request: GitPatchRequest): Promise<GitPatch> {
    const { from, ...rest } = request
    return this.#ask(workdir, (git, sessionId) => git.queries.patch({ sessionId, ...rest, ...(from ? { from } : {}) }))
  }

  fileAt(workdir: string, version: string, path: string): Promise<GitFileText | null> {
    return this.#ask(workdir, async (git, sessionId) => headTextOf(await git.queries.original({ sessionId, path, version })))
  }

  pictureAt(workdir: string, version: string, path: string): Promise<string | null> {
    return this.#ask(workdir, async (git, sessionId) => {
      const { exists, data } = await git.queries.originalBytes({ sessionId, path, version })
      if (!exists) return null
      if (data === null) throw new Error(t('compare.pictureTooBig'))
      return `data:${pictureMimeOf(path)};base64,${data}`
    })
  }

  switchBranch(workdir: string, ref: string): Promise<GitRefs> {
    return this.#ask(workdir, (git, sessionId) => git.commands.switchBranch({ sessionId, ref }))
  }

  createBranch(workdir: string, branch: GitNewBranch): Promise<GitRefs> {
    return this.#ask(workdir, (git, sessionId) => git.commands.createBranch({ sessionId, ...branch }))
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

  async #ask<T>(workdir: string, run: (git: GitClient, sessionId: string) => Promise<T>): Promise<T> {
    const sessionId = await this.#deps.sessionFor(workdir)
    if (!sessionId) throw new Error(t('diff.noSession'))
    try {
      return await run(await this.#deps.git(), sessionId)
    } catch (error) {
      throw plainError(error)
    }
  }
}
