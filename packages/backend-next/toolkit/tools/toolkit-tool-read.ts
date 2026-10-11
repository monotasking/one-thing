import { promises as fs } from 'node:fs'
import type { Tool } from '../toolkit-tool.js'
import { requireString } from '../toolkit-tool.js'
import { resolveInsideWorkdir } from '../toolkit-path.js'

export const READ_OUTPUT_LIMIT_BYTES = 200 * 1024

export const readTool: Tool<{ path: string }> = {
  id: 'read',
  description: '读工作目录里的一个文本文件。',
  inputSchema: { type: 'object', properties: { path: { type: 'string', description: '相对工作目录的路径' } }, required: ['path'] },
  effects: ['fs_read'],
  validate: (args) => ({ path: requireString('read', args, 'path') }),
  apply: async ({ path: relative }, ctx) => {
    const absolute = resolveInsideWorkdir('read', ctx.workdir, relative)
    const buffer = await fs.readFile(absolute)
    const text = buffer.subarray(0, READ_OUTPUT_LIMIT_BYTES).toString('utf8')
    return { text: buffer.length > READ_OUTPUT_LIMIT_BYTES ? `${text}\n[截断:文件共 ${buffer.length} 字节]` : text }
  },
}
