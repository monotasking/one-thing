import { ContractError } from '@onething/contract/contract-define'
import type { GitTool } from './git-run.js'

export async function findCommit(tool: GitTool, root: string, revision: string): Promise<string | null> {
  const outcome = await tool.run(root, ['rev-parse', '--verify', '--quiet', `${revision}^{commit}`])
  return outcome.exitCode === 0 ? outcome.stdout.toString('utf8').trim() : null
}

export async function commitOf(tool: GitTool, root: string, revision: string): Promise<string> {
  const oid = await findCommit(tool, root, revision)
  if (oid === null) throw new ContractError('REVISION_NOT_FOUND', `没有这个提交、分支或标签:${revision}`, { revision })
  return oid
}
