import { constants, promises as fs, writeSync } from 'node:fs'
import http from 'node:http'
import { SHELL_COMMAND_PASS_ENV, SHELL_COMMAND_URL_ENV, STARTS_PROGRAM, shellQuoted } from './toolkit-shell-quote.ts'

interface Answer {
  readonly stdout: string
  readonly stderr: string
  readonly exitCode: number
}

interface ProgramStart {
  readonly file: string
  readonly args: readonly string[]
  readonly env: Readonly<Record<string, string>>
}

const STDIN_ARG = '-'
const START_FD = 3
const SHEBANG = '#!'
const SHEBANG_MAX_BYTES = 1024
const NOT_RUNNABLE = 126
const NOT_FOUND = 127

async function readAll(stream: AsyncIterable<Buffer | string>): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks).toString('utf8')
}

async function ask(url: string, pass: string, body: string): Promise<Answer | { readonly start: ProgramStart }> {
  const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
    const request = http.request(url, { method: 'POST', agent: new http.Agent(), headers: { 'content-type': 'application/json', authorization: `Bearer ${pass}` } }, resolve)
    request.once('error', reject)
    request.end(body)
  })
  const text = await readAll(response)
  if (response.statusCode !== 200) throw new Error(text)
  return JSON.parse(text) as Answer | { readonly start: ProgramStart }
}

function withNewline(text: string): string {
  return text === '' || text.endsWith('\n') ? text : `${text}\n`
}

function refused(stderr: string, exitCode: number): Answer {
  return { stdout: '', stderr, exitCode }
}

async function shebangWords(file: string): Promise<readonly string[]> {
  const handle = await fs.open(file, 'r')
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(SHEBANG_MAX_BYTES), 0, SHEBANG_MAX_BYTES, 0)
    const [line] = buffer.toString('utf8', 0, bytesRead).split(/\r?\n/, 1)
    return line.startsWith(SHEBANG) ? line.slice(SHEBANG.length).trim().split(/\s+/).filter((word) => word !== '') : []
  } finally {
    await handle.close()
  }
}

async function startLine({ file, args, env }: ProgramStart): Promise<string | Answer> {
  const isFile = await fs.stat(file).then((stat) => stat.isFile(), () => false)
  if (!isFile) return refused(`${file}: no such file`, NOT_FOUND)
  const executable = await fs.access(file, constants.X_OK).then(() => true, () => false)
  const interpreter = executable ? [] : await shebangWords(file)
  if (!executable && interpreter.length === 0) return refused(`${file}: not executable, and its first line does not name an interpreter (#!)`, NOT_RUNNABLE)
  return [
    `unset ${SHELL_COMMAND_URL_ENV} ${SHELL_COMMAND_PASS_ENV}`,
    ...Object.entries(env).map(([name, value]) => `export ${name}=${shellQuoted(value)}`),
    `exec ${[...interpreter, file, ...args].map(shellQuoted).join(' ')}`,
  ].join('\n')
}

function print(answer: Answer): void {
  process.stdout.once('error', () => { process.exit(0) })
  process.stdout.write(withNewline(answer.stdout))
  process.stderr.write(withNewline(answer.stderr))
  process.exitCode = answer.exitCode
}

async function main(): Promise<void> {
  const [mode, name, ...args] = process.argv.slice(2)
  const { [SHELL_COMMAND_URL_ENV]: url, [SHELL_COMMAND_PASS_ENV]: pass } = process.env
  if (url === undefined || pass === undefined) throw new Error('only works inside the bash tool')
  const stdin = mode !== STARTS_PROGRAM && args.includes(STDIN_ARG) ? await readAll(process.stdin) : ''
  const answer = await ask(url, pass, JSON.stringify({ name, args, stdin }))
  if (!('start' in answer)) return print(answer)
  const line = await startLine(answer.start)
  if (typeof line !== 'string') return print(line)
  writeSync(START_FD, line)
}

main().catch((err: unknown) => {
  process.stderr.write(withNewline(err instanceof Error ? err.message : String(err)))
  process.exitCode = 1
})
