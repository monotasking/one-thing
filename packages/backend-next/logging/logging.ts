/**
 * 日志。产品代码只拿 `Logger` 接口说话;谁来构造、写到哪由装配决定,import 这个文件不做任何事。
 *
 * 交出:接口 `Logger` / `LogFields`;两只实现 `noopLogger`(测试与库场景)、`createStderrLogger`(JSON 行写 stderr)。
 * 依赖:无。
 *
 * 规矩:`msg` 是固定短句,变量放 `fields`,错误放 `fields.err`。
 */

export type LogFields = Record<string, unknown>

export interface Logger {
  debug(msg: string, fields?: LogFields): void
  info(msg: string, fields?: LogFields): void
  warn(msg: string, fields?: LogFields): void
  error(msg: string, fields?: LogFields): void
  /** 带命名空间前缀的子 logger:`log.child('storage')` 记出来的行 `ns` 是 `storage`。 */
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

/** 每行一个 JSON 对象:`{ time, level, ns, msg, ...fields }`;`fields.err` 展开成 name / message / stack。 */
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
