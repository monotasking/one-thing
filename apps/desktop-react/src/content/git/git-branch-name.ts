import type { GitRefs } from '../../data/git-source'

export type BranchNameProblem = 'invalid' | 'taken'

const FORBIDDEN = /[\s~^:?*[\\]|\.\.|@\{|\/\/|^[-/.]|\/\.|[/.]$|\.lock$|^@$/

export function branchNameProblem(name: string, refs: GitRefs): BranchNameProblem | null {
  if (FORBIDDEN.test(name)) return 'invalid'
  return refs.refs.some((ref) => ref.kind === 'branch' && ref.name === name) ? 'taken' : null
}
