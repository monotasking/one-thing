import { spawn } from 'node:child_process'
import type { Tool } from '../toolkit-tool.js'
import { requireString } from '../toolkit-tool.js'

export const BASH_DEFAULT_TIMEOUT_MS = 30_000
export const BASH_OUTPUT_LIMIT_BYTES = 200 * 1024

export const bashTool: Tool<{ command: string; timeoutMs: number }> = {
  id: 'bash',
  description: '在工作目录里跑一条 bash 命令,返回 stdout 与 stderr。',
  inputSchema: { type: 'object', properties: { command: { type: 'string' }, timeoutMs: { type: 'number' } }, required: ['command'] },
  effects: ['shell_exec'],
  validate: (args) => {
    const timeout = (args as Record<string, unknown> | null)?.timeoutMs
    return { command: requireString('bash', args, 'command'), timeoutMs: typeof timeout === 'number' && timeout > 0 ? timeout : BASH_DEFAULT_TIMEOUT_MS }
  },
  apply: ({ command, timeoutMs }, ctx) => new Promise((resolve) => {
    const child = spawn('bash', ['-c', command], { cwd: ctx.workdir, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    let truncated = false
    const collect = (chunk: Buffer): void => {
      if (output.length >= BASH_OUTPUT_LIMIT_BYTES) { truncated = true; return }
      output += chunk.toString('utf8')
    }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    const timer = setTimeout(() => { child.kill('SIGKILL'); output += `\n[超时 ${timeoutMs}ms,已杀掉]` }, timeoutMs)
    const onAbort = (): void => { child.kill('SIGKILL') }
    ctx.signal.addEventListener('abort', onAbort, { once: true })
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      ctx.signal.removeEventListener('abort', onAbort)
      const tail = truncated ? `\n[输出截断于 ${BASH_OUTPUT_LIMIT_BYTES} 字节]` : ''
      resolve({ text: `${output}${tail}\n[exit ${code ?? `signal ${signal}`}]` })
    })
  }),
}
