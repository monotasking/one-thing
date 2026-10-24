import type { FoldedBranch, FoldedMessage, FoldedSession } from './session-fold.js'

export function messagesOnBranch(fold: FoldedSession, branchId: string): FoldedMessage[] {
  return fold.messages.filter(onBranchChain(fold, branchId))
}

export function onBranchChain(fold: FoldedSession, branchId: string): (item: { readonly branchId: string; readonly seq: number }) => boolean {
  const chain: Array<{ id: string; untilSeq: number | null }> = []
  let current: string | null = branchId
  let untilSeq: number | null = null
  while (current !== null) {
    chain.push({ id: current, untilSeq })
    const branch: FoldedBranch | undefined = fold.branches[current]
    if (!branch) break
    untilSeq = branch.fromMessageId === null ? 0 : fold.messages.find((m) => m.id === branch.fromMessageId)?.seq ?? untilSeq
    current = branch.parentBranchId
  }
  return (item) => chain.some((link) => link.id === item.branchId && (link.untilSeq === null || item.seq <= link.untilSeq))
}
