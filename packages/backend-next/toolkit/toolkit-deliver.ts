import { promises as fs } from 'node:fs'
import path from 'node:path'
import { NOTICE_ATTACHMENT_MAX_BYTES, type NoticeAttachment } from '@onething/contract/session-records'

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

export async function deliverableFile(file: string, requested: string): Promise<NoticeAttachment> {
  const real = await fs.realpath(file).catch(() => null)
  if (real === null) throw new Error(`${requested} 不存在`)
  const stat = await fs.stat(real)
  if (!stat.isFile()) throw new Error(`${requested} 不是普通文件,只交普通文件`)
  if (stat.size > NOTICE_ATTACHMENT_MAX_BYTES) throw new Error(`${requested} 有 ${stat.size} 字节,超过 ${NOTICE_ATTACHMENT_MAX_BYTES / 1024 / 1024}MB`)
  const name = path.basename(real)
  return { path: real, name, mime: MIME_BY_EXTENSION.get(path.extname(name).toLowerCase()) ?? 'application/octet-stream', bytes: stat.size }
}
