import { promises as fs } from 'node:fs'
import path from 'node:path'
import { NOTICE_ATTACHMENT_MAX_BYTES, type NoticeAttachment } from '@onething/contract/session-records'

export interface DeliveryScope {
  readonly workdir: string | null
}

const MIME_BY_EXTENSION: ReadonlyMap<string, string> = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
  ['.pdf', 'application/pdf'],
  ['.txt', 'text/plain'],
  ['.md', 'text/markdown'],
  ['.csv', 'text/csv'],
  ['.json', 'application/json'],
  ['.html', 'text/html'],
  ['.zip', 'application/zip'],
  ['.mp3', 'audio/mpeg'],
  ['.mp4', 'video/mp4'],
])

export async function deliverableFile(scope: DeliveryScope, requested: string): Promise<NoticeAttachment> {
  if (!path.isAbsolute(requested) && scope.workdir === null) throw new Error(`这个会话没有工作目录,请写绝对路径(收到的是 ${requested})`)
  const real = await fs.realpath(path.resolve(scope.workdir ?? '/', requested)).catch(() => null)
  if (real === null) throw new Error(`${requested} 不存在`)
  const stat = await fs.stat(real)
  if (!stat.isFile()) throw new Error(`${requested} 不是普通文件,只交普通文件`)
  if (stat.size > NOTICE_ATTACHMENT_MAX_BYTES) throw new Error(`${requested} 有 ${stat.size} 字节,超过 ${NOTICE_ATTACHMENT_MAX_BYTES / 1024 / 1024}MB`)
  const name = path.basename(real)
  return { path: real, name, mime: MIME_BY_EXTENSION.get(path.extname(name).toLowerCase()) ?? 'application/octet-stream', bytes: stat.size }
}
