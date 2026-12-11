import { filesRouter } from '@shared/ipc/files'
import { revealLocalPath } from '../platform/host'
import type {
  FilesActionResponse,
  FilesListDirectoryResponse,
  FilesListRequest,
  FilesListResponse,
  FilesReadContentResponse,
  FilesSaveContentResponse,
  FilesStatResponse,
} from '@shared/ipc/files'

export interface FilesPort {
  ready(): Promise<unknown>
  listDirectory(path: string): Promise<FilesListDirectoryResponse>
  stat(path: string): Promise<FilesStatResponse>
  readContent(path: string, maxSize: number): Promise<FilesReadContentResponse>
  saveContent(
    path: string,
    content: string,
    expectedMtimeMs?: number,
  ): Promise<FilesSaveContentResponse>
  reveal(path: string): Promise<FilesActionResponse>
  list(request: FilesListRequest): Promise<FilesListResponse>
}

let port: FilesPort | undefined

export function configureFilesPort(next: FilesPort | undefined): void {
  port = next
}

async function realPort(): Promise<FilesPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const filesApi = client.api(filesRouter)
  return {
    ready: () => whenConnected(),
    listDirectory: (path) => filesApi.listDirectory({ path }),
    stat: (path) => filesApi.stat({ path }),
    readContent: (path, maxSize) => filesApi.readContent({ path, maxSize }),
    saveContent: (path, content, expectedMtimeMs) =>
      filesApi.saveContent({ path, content, ...(expectedMtimeMs ? { expectedMtimeMs } : {}) }),
    reveal: async (path) => {
      const target = await filesApi.revealTarget({ path })
      if (!target.success || !target.path) return { success: false, ...(target.error ? { error: target.error } : {}) }
      const outcome = await revealLocalPath(target.path)
      if (outcome.ok) return { success: true }
      return { success: false, error: outcome.reason === 'failed' ? outcome.error : 'this client cannot reveal files' }
    },
    list: (request) => filesApi.list(request),
  }
}

let pending: Promise<FilesPort> | undefined

export function filesPort(): Promise<FilesPort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}
