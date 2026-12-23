import { ContractError } from '@onething/contract/contract-define'
import { commitOf, findCommit } from './git-revision.js'
import { firstLineOf, type GitTool } from './git-run.js'

const LOCAL = 'refs/heads/'
const REMOTE = 'refs/remotes/'

const OVERWRITES = /would (?:be (?:overwritten|removed)|lose untracked)/

export interface NewBranch {
  readonly name: string
  readonly from: string
  readonly switch: boolean
}

async function linesOf(tool: GitTool, root: string, args: readonly string[]): Promise<string[]> {
  return (await tool.check(root, args)).stdout.toString('utf8').split('\n').filter((line) => line !== '')
}

async function writeRefs(tool: GitTool, root: string, args: readonly string[]): Promise<void> {
  const outcome = await tool.write(root, args)
  if (outcome.exitCode === 0) return
  const said = outcome.stderr.toString('utf8')
  if (OVERWRITES.test(said)) {
    const files = said.split('\n').filter((line) => line.startsWith('\t')).map((line) => line.slice(1))
    throw new ContractError('LOCAL_CHANGES', `没提交的改动会被盖掉:${files.join('、')}`, { files })
  }
  throw new ContractError('GIT_FAILED', firstLineOf(outcome.stderr) || `git ${args[0]} 退出码 ${outcome.exitCode}`, { args: [...args], exitCode: outcome.exitCode })
}

async function refuseOccupied(tool: GitTool, root: string, name: string): Promise<void> {
  const [worktree = ''] = await linesOf(tool, root, ['for-each-ref', '--format=%(worktreepath)', `${LOCAL}${name}`])
  if (worktree !== '' && worktree !== root) throw new ContractError('BRANCH_IN_USE', `分支 ${name} 已经在 ${worktree} 里检出`, { branch: name, worktree })
}

async function localNameOf(tool: GitTool, root: string, remoteRef: string): Promise<string> {
  const rest = remoteRef.slice(REMOTE.length)
  const remotes = (await linesOf(tool, root, ['remote'])).filter((remote) => rest.startsWith(`${remote}/`)).sort((a, b) => b.length - a.length)
  return rest.slice((remotes[0] ?? rest.split('/')[0]).length + 1)
}

export async function switchBranch(tool: GitTool, root: string, ref: string): Promise<void> {
  await commitOf(tool, root, ref)
  const name = ref.startsWith(LOCAL) ? ref.slice(LOCAL.length) : await localNameOf(tool, root, ref)
  if ((await findCommit(tool, root, `${LOCAL}${name}`)) === null) return writeRefs(tool, root, ['switch', '--create', name, '--track', ref])
  await refuseOccupied(tool, root, name)
  return writeRefs(tool, root, ['switch', '--no-guess', name])
}

async function refuseName(tool: GitTool, root: string, name: string): Promise<void> {
  const checked = await tool.run(root, ['check-ref-format', '--branch', name])
  if (checked.exitCode !== 0 || checked.stdout.toString('utf8').trim() !== name) throw new ContractError('INVALID_BRANCH_NAME', `「${name}」不能当分支名`, { name })
  const branches = await linesOf(tool, root, ['for-each-ref', '--format=%(refname:lstrip=2)', LOCAL])
  const taken = branches.find((branch) => branch === name || branch.startsWith(`${name}/`) || name.startsWith(`${branch}/`))
  if (taken !== undefined) throw new ContractError('BRANCH_EXISTS', `已经有分支 ${taken}`, { branch: taken })
}

export async function createBranch(tool: GitTool, root: string, request: NewBranch): Promise<void> {
  await refuseName(tool, root, request.name)
  await commitOf(tool, root, request.from)
  await writeRefs(tool, root, request.switch ? ['switch', '--no-track', '--create', request.name, request.from] : ['branch', '--no-track', request.name, request.from])
}
