import { promises as fs } from 'node:fs'
import path from 'node:path'
import { NOTICE_ATTACHMENT_MAX_BYTES, type NoticeAttachment, type SessionOrigin } from '@onething/contract/session-records'
import { insideWorkdir } from './toolkit-file-tool.js'
import { NO_WORKDIR_REFUSAL } from './toolkit-tool.js'

export interface DeliveryScope {
  readonly sessionId: string
  readonly origin: SessionOrigin
  readonly workdir: string | null
}

const NO_ONE_TO_DELIVER = '这一轮不是从别的会话发起的,没有人可交'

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
  if (scope.origin.sessionId === scope.sessionId) throw new Error(NO_ONE_TO_DELIVER)
  if (scope.workdir === null) throw new Error(NO_WORKDIR_REFUSAL)
  const relative = insideWorkdir(scope.workdir, requested)
  if (relative === null) throw new Error(`路径 ${requested} 在工作目录之外`)
  const real = await fs.realpath(path.join(path.resolve(scope.workdir), relative)).catch(() => null)
  if (real === null) throw new Error(`${requested} 不存在`)
  if (insideWorkdir(await fs.realpath(path.resolve(scope.workdir)), real) === null) throw new Error(`${requested} 解析符号链接后在工作目录之外,不交`)
  const stat = await fs.stat(real)
  if (!stat.isFile()) throw new Error(`${requested} 不是普通文件,只交普通文件`)
  if (stat.size > NOTICE_ATTACHMENT_MAX_BYTES) throw new Error(`${requested} 有 ${stat.size} 字节,超过 ${NOTICE_ATTACHMENT_MAX_BYTES / 1024 / 1024}MB`)
  const name = path.basename(relative)
  return { path: real, name, mime: MIME_BY_EXTENSION.get(path.extname(name).toLowerCase()) ?? 'application/octet-stream', bytes: stat.size }
}
