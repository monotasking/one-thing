import type { GitFileText } from './changes-source'
import type { GitChanges, GitCommit, GitLog, GitPatch, GitRefs } from './next/git-next'

export interface GitLogRequest {
  readonly ref?: string
  readonly search?: string
  readonly author?: string
  readonly since?: number
  readonly path?: string
  readonly skip: number
  readonly limit: number
}

export interface GitPatchRequest {
  readonly base: string | null
  readonly target: string
  readonly path: string
  readonly from?: string
}

export interface GitNewBranch {
  readonly name: string
  readonly from: string
}

export interface GitBackend {
  refs(workdir: string): Promise<GitRefs | null>
  log(workdir: string, request: GitLogRequest): Promise<GitLog>
  authors(workdir: string): Promise<readonly string[]>
  commit(workdir: string, oid: string): Promise<GitCommit>
  changes(workdir: string, target: string, from?: string): Promise<GitChanges>
  patch(workdir: string, request: GitPatchRequest): Promise<GitPatch>
  fileAt(workdir: string, version: string, path: string): Promise<GitFileText | null>
  pictureAt(workdir: string, version: string, path: string): Promise<string | null>
  switchBranch(workdir: string, ref: string): Promise<GitRefs>
  createBranch(workdir: string, branch: GitNewBranch): Promise<GitRefs>
  watch(onStale: (repoRoot: string | null) => void): () => void
}
