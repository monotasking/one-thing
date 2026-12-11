import type { BlockModel } from '../../../model/blocks'


export const RUNNABLE_LANGS = new Set(['bash', 'sh', 'zsh', 'shell', 'console'])

export function runnableScriptOf(source: string): string {
  return source
    .split('\n')
    .map((line) => line.replace(/^\s*\$ /, ''))
    .join('\n')
}

export function isRunnableCode(model: Extract<BlockModel, { kind: 'code' }>): boolean {
  if (!model.closed) return false
  return RUNNABLE_LANGS.has((model.lang ?? '').toLowerCase())
}
