
const KEY = 'onething.terminal.cwd.v1'
export const TERMINAL_MEMORY_LIMIT = 32

type Book = { id: string; cwd: string }[]

function read(): Book {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (row): row is { id: string; cwd: string } =>
        !!row
        && typeof row === 'object'
        && typeof (row as { id?: unknown }).id === 'string'
        && typeof (row as { cwd?: unknown }).cwd === 'string',
    )
  } catch {
    return []
  }
}

function write(book: Book): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(book))
  } catch {
  }
}

export function rememberTerminalCwd(id: string, cwd: string): void {
  if (!id || !cwd) return
  const book = read().filter((row) => row.id !== id)
  book.push({ id, cwd })
  write(book.slice(-TERMINAL_MEMORY_LIMIT))
}

export function terminalCwdOf(id: string): string | undefined {
  return read().find((row) => row.id === id)?.cwd
}

export function forgetTerminalCwd(id: string): void {
  const book = read()
  const next = book.filter((row) => row.id !== id)
  if (next.length !== book.length) write(next)
}

export function resetTerminalMemory(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
  }
}
