import type { FilesBackend } from './files-backend'

export const readPictureViaMarkdownRpc: NonNullable<FilesBackend['pictureSource']> = async (path: string) => {
  try {
    const [{ onethingClient }, { markdownRouter }] = await Promise.all([
      import('../platform/connection'),
      import('@shared/ipc/markdown'),
    ])
    const client = await onethingClient()
    const answer = await client.api(markdownRouter).resolveAsset({ documentPath: path, rawTarget: path })
    return answer.success ? answer.asset?.dataUrl ?? null : null
  } catch {
    return null
  }
}
