export const TERMINAL_TERM = 'xterm-256color'

export const BACKEND_LAUNCH_VARIABLES = /^(ELECTRON_RUN_AS_NODE|ONETHING_NEXT_.+)$/

export interface LoginShell {
  readonly file: string
  readonly args: readonly string[]
  readonly env: Readonly<Record<string, string | undefined>>
}

export function loginShell(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): LoginShell {
  const file = env.SHELL !== undefined && env.SHELL !== '' ? env.SHELL : platform === 'darwin' ? '/bin/zsh' : '/bin/bash'
  const userEnv = Object.fromEntries(Object.entries(env).filter(([name]) => !BACKEND_LAUNCH_VARIABLES.test(name)))
  return { file, args: ['-l'], env: { ...userEnv, TERM: TERMINAL_TERM, COLORTERM: 'truecolor' } }
}
