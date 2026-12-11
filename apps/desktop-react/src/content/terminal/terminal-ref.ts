import type { ContentRef } from '../../workbench/kinds'

export const TERMINAL_KIND = 'terminal'

export const terminalRef = (id: string): ContentRef => ({ kind: TERMINAL_KIND, key: id })

export function terminalIdOf(ref: ContentRef): string | null {
  return ref.kind === TERMINAL_KIND ? ref.key : null
}
