import { create } from 'zustand'


export const INSTALL_LOG_LINES = 200

interface InstallLogState {
  readonly byTool: Readonly<Record<string, readonly string[]>>
}

export const useInstallLog = create<InstallLogState>()(() => ({ byTool: {} }))

export function appendInstallLines(
  previous: readonly string[],
  chunk: string,
  limit = INSTALL_LOG_LINES,
): readonly string[] {
  if (!chunk) return previous
  const parts = chunk.replace(/\r\n?/g, '\n').split('\n')
  const lines = [...previous]
  const head = parts.shift() ?? ''
  if (lines.length === 0) lines.push(head)
  else lines[lines.length - 1] = `${lines[lines.length - 1]}${head}`
  for (const part of parts) lines.push(part)
  return lines.length > limit ? lines.slice(lines.length - limit) : lines
}

export function appendInstallOutput(tool: string, chunk: string): void {
  if (!tool) return
  useInstallLog.setState((state) => ({
    byTool: { ...state.byTool, [tool]: appendInstallLines(state.byTool[tool] ?? [], chunk) },
  }))
}

export function clearInstallOutput(tool: string): void {
  useInstallLog.setState((state) => {
    if (!(tool in state.byTool)) return state
    const byTool = { ...state.byTool }
    delete byTool[tool]
    return { byTool }
  })
}

export function resetInstallLog(): void {
  useInstallLog.setState({ byTool: {} })
}
