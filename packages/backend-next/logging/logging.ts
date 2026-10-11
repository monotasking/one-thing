export type LogFields = Record<string, unknown>

export interface Logger {
  debug(msg: string, fields?: LogFields): void
  info(msg: string, fields?: LogFields): void
  warn(msg: string, fields?: LogFields): void
  error(msg: string, fields?: LogFields): void

  child(ns: string): Logger
}

const noop = (): void => {}

export const noopLogger: Logger = {
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  child: () => noopLogger,
}

type Level = 'debug' | 'info' | 'warn' | 'error'

function serializeError(err: unknown): LogFields {
  if (err instanceof Error) return { name: err.name, message: err.message, stack: err.stack }
  return { value: String(err) }
}

export function createStderrLogger(ns: string, write: (line: string) => void = (line) => process.stderr.write(line)): Logger {
  const emit = (level: Level, msg: string, fields?: LogFields): void => {
    const { err, ...rest } = fields ?? {}
    const row: LogFields = { time: Date.now(), level, ns, msg, ...rest }
    if (err !== undefined) row.err = serializeError(err)
    write(`${JSON.stringify(row)}\n`)
  }
  return {
    debug: (msg, fields) => emit('debug', msg, fields),
    info: (msg, fields) => emit('info', msg, fields),
    warn: (msg, fields) => emit('warn', msg, fields),
    error: (msg, fields) => emit('error', msg, fields),
    child: (sub) => createStderrLogger(`${ns}.${sub}`, write),
  }
}
