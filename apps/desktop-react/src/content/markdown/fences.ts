
export type FenceId = 'code' | 'math'

export interface OpenFence {
  readonly id: FenceId
  readonly marker: string
}

interface FenceKindDef {
  readonly id: FenceId
  open(line: string): string | undefined
  close(line: string, marker: string): boolean
}

const CODE_FENCE_LINE = /^ {0,3}(`{3,}|~{3,})/
const CODE_FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/

const MATH_FENCE_LINE = /^ {0,3}(\$\$+)[^$]*$/
const MATH_FENCE_CLOSE = /^ {0,3}\$\$+[ \t]*$/

export const TEX_BLOCK_OPEN = '\\['
export const TEX_BLOCK_CLOSE = '\\]'

const CODE: FenceKindDef = {
  id: 'code',
  open: (line) => CODE_FENCE_LINE.exec(line)?.[1],
  close: (line, marker) => CODE_FENCE_CLOSE.test(line) && line.trimStart()[0] === marker[0],
}

const MATH: FenceKindDef = {
  id: 'math',
  open: (line) => {
    if (line.trim() === TEX_BLOCK_OPEN) return TEX_BLOCK_OPEN
    return MATH_FENCE_LINE.exec(line)?.[1]
  },
  close: (line, marker) => {
    if (MATH_FENCE_CLOSE.test(line)) return true
    return marker === TEX_BLOCK_OPEN && line.trim() === TEX_BLOCK_CLOSE
  },
}

const FENCE_KINDS: readonly FenceKindDef[] = [CODE, MATH]

export function openFence(line: string): OpenFence | undefined {
  for (const kind of FENCE_KINDS) {
    const marker = kind.open(line)
    if (marker !== undefined) return { id: kind.id, marker }
  }
  return undefined
}

export function closeFence(line: string, fence: OpenFence): boolean {
  const kind = FENCE_KINDS.find((entry) => entry.id === fence.id)
  return kind !== undefined && kind.close(line, fence.marker)
}
