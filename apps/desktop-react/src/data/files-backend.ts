import type { FilesDirectoryEntry } from '@shared/ipc/files'


export interface FileStatFacts {
  path: string
  type?: 'file' | 'directory'
  size?: number
  mtimeMs?: number
}

export class HomePathError extends Error {
  readonly backendError: string | undefined
  constructor(backendError: string | undefined) {
    super(backendError ?? 'home path did not resolve')
    this.name = 'HomePathError'
    this.backendError = backendError
  }
}

export type FileTextRead =
  | {
      readonly ok: true
      readonly content: string
      readonly size: number
      readonly isBinary: boolean | undefined
      readonly mtimeMs: number | undefined
    }
  | { readonly ok: false; readonly error: string | undefined }

export type FileSaveOutcome =
  | { readonly ok: true; readonly mtimeMs: number | undefined }
  | { readonly ok: false; readonly conflict: boolean; readonly error: string | undefined }

export type FileRenameOutcome =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly error: string; readonly detail: string | undefined }

export interface FilesBackend {
  listDir(path: string): Promise<FilesDirectoryEntry[]>
  stat(path: string): Promise<FileStatFacts>
  resolveHome(path: string): Promise<string>
  homeDir(): Promise<string | null>
  readText(path: string, maxBytes: number): Promise<FileTextRead>
  reveal(path: string): Promise<void>
  readonly save?: (path: string, content: string, expectedMtimeMs: number | undefined) => Promise<FileSaveOutcome>
  readonly rename?: (path: string, name: string) => Promise<FileRenameOutcome>
  readonly watchDir?: (path: string, onChange: () => void) => () => void
  readonly pictureSource?: (path: string) => Promise<string | null>
  readonly mediaSource?: (path: string) => Promise<string | null>
}
