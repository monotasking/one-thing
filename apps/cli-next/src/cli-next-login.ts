import { spawn } from 'node:child_process'
import { credentialsContract, type LoginSignal } from '@onething/contract/credentials'
import type { StreamFrame } from '@onething/contract/contract-define'
import { flagString, flagValue, type ParsedArgs } from './cli-next-args.js'
import { connect } from './cli-next-connect.js'
import { EXIT_CONTRACT_ERROR, EXIT_OK, printJson } from './cli-next-output.js'

const EXIT_INTERRUPTED = 130

export async function runLogin(args: ParsedArgs): Promise<number> {
  const providerId = args.positional[1]
  const { client } = await connect(args.storeRoot)
  const credentials = client.of(credentialsContract)
  if (providerId === undefined) {
    printJson({ kind: 'login/providers', providers: await credentials.queries.oauthProviders({}) })
    return EXIT_OK
  }
  const credentialId = flagString(args.flags, 'account')
  const spaceId = flagValue(args.flags, 'space')
  const controller = new AbortController()
  const frames = client.transport.stream({ signal: controller.signal })[Symbol.asyncIterator]()
  await untilReady(frames)
  const started = await credentials.commands.login({ providerId, ...(credentialId === undefined ? {} : { credentialId }), ...(spaceId === undefined ? {} : { spaceId }) })
  printJson({ kind: 'login', ...started })
  if (args.flags['no-browser'] !== true) openBrowser(started.url)
  const interrupted = new Promise<number>((resolve) => {
    process.once('SIGINT', () => {
      credentials.commands.loginCancel({ flowId: started.flowId }).catch(() => undefined).finally(() => resolve(EXIT_INTERRUPTED))
    })
  })
  const code = await Promise.race([waitForEnd(frames, started.flowId), interrupted])
  controller.abort()
  return code
}

async function untilReady(frames: AsyncIterator<StreamFrame>): Promise<void> {
  for (;;) {
    const next = await frames.next()
    if (next.done === true || next.value.kind === 'ready') return
  }
}

async function waitForEnd(frames: AsyncIterator<StreamFrame>, flowId: string): Promise<number> {
  for (;;) {
    const next = await frames.next()
    if (next.done === true) {
      printJson({ kind: 'login/lost', flowId, error: '和后端的事件流断了,不知道这次登录的结果(credentials logins 查)' })
      return EXIT_CONTRACT_ERROR
    }
    const frame = next.value
    if (frame.kind !== 'signal' || frame.name !== 'credentials.login') continue
    const signal = frame.payload as LoginSignal
    if (signal.flowId !== flowId || signal.phase === 'pending') continue
    if (signal.phase === 'completed') {
      printJson({ kind: 'login/completed', flowId, credentialId: signal.credentialId })
      return EXIT_OK
    }
    printJson({ kind: `login/${signal.phase}`, flowId, error: signal.error })
    return EXIT_CONTRACT_ERROR
  }
}

function openBrowser(url: string): void {
  const [command, args] = browserCommand(url)
  try {
    const child = spawn(command, args, { stdio: 'ignore', detached: true, windowsVerbatimArguments: process.platform === 'win32' })
    child.on('error', () => { printJson({ kind: 'login/browser', opened: false, message: '打不开浏览器,把上面那行的 url 复制到浏览器里打开' }) })
    child.unref()
  } catch {
    printJson({ kind: 'login/browser', opened: false, message: '打不开浏览器,把上面那行的 url 复制到浏览器里打开' })
  }
}

function browserCommand(url: string): readonly [string, readonly string[]] {
  if (process.platform === 'darwin') return ['open', [url]]
  if (process.platform === 'win32') return ['cmd', ['/c', 'start', '""', `"${url}"`]]
  return ['xdg-open', [url]]
}
