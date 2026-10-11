export const EXIT_OK = 0
export const EXIT_CONTRACT_ERROR = 1
export const EXIT_USAGE = 2
export const EXIT_NO_BACKEND = 3

export function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value)}\n`)
}

export function printLine(text: string): void {
  process.stdout.write(`${text}\n`)
}

export class CliExit extends Error {
  constructor(readonly code: number, readonly payload: unknown) {
    super(typeof payload === 'string' ? payload : JSON.stringify(payload))
    this.name = 'CliExit'
  }
}

export function usage(message: string): CliExit {
  return new CliExit(EXIT_USAGE, { error: { code: 'USAGE', message } })
}
