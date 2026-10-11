import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { Tool } from '../toolkit-tool.js'
import { requireString, ToolArgsError } from '../toolkit-tool.js'
import { resolveInsideWorkdir } from '../toolkit-path.js'

export const writeTool: Tool<{ path: string; content: string }> = {
  id: 'write',
  description: '把文本整份写进工作目录里的一个文件,没有就建。',
  inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
  effects: ['fs_write'],
  validate: (args) => {
    const content = (args as Record<string, unknown> | null)?.content
    if (typeof content !== 'string') throw new ToolArgsError('write', 'content 要是字符串')
    return { path: requireString('write', args, 'path'), content }
  },
  apply: async ({ path: relative, content }, ctx) => {
    const absolute = resolveInsideWorkdir('write', ctx.workdir, relative)
    await fs.mkdir(path.dirname(absolute), { recursive: true })
    await fs.writeFile(absolute, content)
    return { text: `已写 ${relative}(${Buffer.byteLength(content, 'utf8')} 字节)` }
  },
}
