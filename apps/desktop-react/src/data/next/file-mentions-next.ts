import type { ContractClient } from '@onething/client-next/client-next-client'
import { workspaceContract, type WorkspaceContract, type WorkspaceFile } from '@onething/contract/workspace'
import type { FileMentionsAnswer, FileMentionsBackend } from '../file-mentions-backend'
import { FILE_MENTION_LIMIT } from '../file-mentions-source'
import type { FileMention } from '../file-mentions-source'
import { nextApi } from './next-connection'


export interface NextFileMentionsDeps {
  readonly workspace: () => Promise<ContractClient<WorkspaceContract>>
}

const DEFAULT_DEPS: NextFileMentionsDeps = { workspace: () => nextApi(workspaceContract) }

function joinPath(workdir: string, relative: string): string {
  return workdir.endsWith('/') ? `${workdir}${relative}` : `${workdir}/${relative}`
}

export function mentionOf(file: WorkspaceFile, workdir: string): FileMention {
  return {
    path: joinPath(workdir, file.path),
    label: file.path,
    type: 'file',
    ...(file.match && file.match.ranges.length > 0 ? { ranges: file.match.ranges } : {}),
  }
}

export class NextFileMentionsBackend implements FileMentionsBackend {
  readonly waitsForComposition = true
  readonly #deps: NextFileMentionsDeps

  constructor(deps: NextFileMentionsDeps = DEFAULT_DEPS) {
    this.#deps = deps
  }

  async search(query: string, cwd: string | null, sessionId: string): Promise<FileMentionsAnswer> {
    if (!sessionId) return { kind: 'note', note: 'composer.fileNoWorkdir' }
    let answer: Awaited<ReturnType<ContractClient<WorkspaceContract>['queries']['files']>>
    try {
      const client = await this.#deps.workspace()
      answer = await client.queries.files({ sessionId, ...(query ? { query } : {}), limit: FILE_MENTION_LIMIT })
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === 'NO_WORKDIR') return { kind: 'note', note: 'composer.fileNoWorkdir' }
      throw error
    }
    if (answer.sensitiveWorkdir) return { kind: 'note', note: 'composer.fileSensitiveWorkdir' }
    if (!cwd) return { kind: 'hits', mentions: [], ranked: true }
    return { kind: 'hits', mentions: answer.items.map((file) => mentionOf(file, cwd)), ranked: true }
  }
}
