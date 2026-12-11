import type { FilesBackend } from './files-backend'
import { HomePathError } from './files-backend'
import { filesPort } from './files-port'
import { readPictureViaMarkdownRpc } from './legacy-picture-source'

export const legacyFilesBackend: FilesBackend = {
  listDir: async (path) => {
    const port = await filesPort()
    const response = await port.listDirectory(path)
    if (!response.success) throw new Error(response.error || 'files.listDirectory 未成功')
    return response.entries ?? []
  },

  stat: async (path) => {
    const port = await filesPort()
    const response = await port.stat(path)
    if (!response.success) throw new Error(response.error || 'files.stat 未成功')
    return {
      path: response.path ?? path,
      ...(response.type ? { type: response.type } : {}),
      ...(response.size === undefined ? {} : { size: response.size }),
      ...(response.mtimeMs === undefined ? {} : { mtimeMs: response.mtimeMs }),
    }
  },

  resolveHome: async (path) => {
    const port = await filesPort()
    const stat = await port.stat(path)
    if (!stat.success || !stat.path) throw new HomePathError(stat.error)
    return stat.path
  },

  homeDir: async () => {
    const { onethingClient } = await import('../platform/connection')
    const client = await onethingClient()
    const caps = await client.capabilities()
    return caps.homeDir ?? null
  },

  pictureSource: readPictureViaMarkdownRpc,

  readText: async (path, maxBytes) => {
    const port = await filesPort()
    const response = await port.readContent(path, maxBytes)
    if (!response.success) return { ok: false, error: response.error }
    const content = response.content ?? ''
    return {
      ok: true,
      content,
      size: response.size ?? content.length,
      isBinary: response.isBinary,
      mtimeMs: response.mtimeMs,
    }
  },

  reveal: async (path) => {
    const port = await filesPort()
    const response = await port.reveal(path)
    if (!response.success) throw new Error(response.error || '')
  },

  save: async (path, content, expectedMtimeMs) => {
    const port = await filesPort()
    const response = await port.saveContent(path, content, expectedMtimeMs)
    if (response.success) return { ok: true, mtimeMs: response.mtimeMs }
    return { ok: false, conflict: response.conflict === true, error: response.error }
  },
}
