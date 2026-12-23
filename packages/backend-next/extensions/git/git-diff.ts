import { ContractError } from '@onething/contract/contract-define'
import { GIT_BINARY_SNIFF_BYTES, GIT_DIFF_MAX_BYTES, GIT_TEXT_MAX_BYTES, type GitDiff, type GitDiffLine, type GitHunk, type GitOriginal } from '@onething/contract/git'
import { firstLineOf, type GitTool } from './git-run.js'

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/

export const DIFF_ARGS: readonly string[] = ['diff', '--no-color', '--no-ext-diff', '--no-textconv']

export function parseUnifiedDiff(text: string): { readonly binary: boolean; readonly hunks: GitHunk[] } {
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  const hunks: GitHunk[] = []
  let binary = false
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    if (/^Binary files .* differ$/.test(line)) binary = true
    const header = HUNK_HEADER.exec(line)
    if (header === null) continue
    const hunk: GitHunk = { oldStart: Number(header[1]), oldLines: header[2] === undefined ? 1 : Number(header[2]), newStart: Number(header[3]), newLines: header[4] === undefined ? 1 : Number(header[4]), section: header[5], lines: [] }
    const body: GitDiffLine[] = []
    let oldLine = hunk.oldStart
    let newLine = hunk.newStart
    let oldLeft = hunk.oldLines
    let newLeft = hunk.newLines
    while ((oldLeft > 0 || newLeft > 0 || lines[index + 1]?.startsWith('\\')) && index + 1 < lines.length) {
      const next = lines[++index]
      const marker = next[0]
      const content = next.slice(1)
      if (marker === '\\') {
        if (body.length > 0) body[body.length - 1] = { ...body[body.length - 1], noNewlineAtEnd: true }
        continue
      }
      if (marker === '+') {
        body.push({ kind: 'add', text: content, oldLine: null, newLine: newLine++, noNewlineAtEnd: false })
        newLeft -= 1
      } else if (marker === '-') {
        body.push({ kind: 'delete', text: content, oldLine: oldLine++, newLine: null, noNewlineAtEnd: false })
        oldLeft -= 1
      } else {
        body.push({ kind: 'context', text: content, oldLine: oldLine++, newLine: newLine++, noNewlineAtEnd: false })
        oldLeft -= 1
        newLeft -= 1
      }
    }
    hunks.push({ ...hunk, lines: body })
  }
  return { binary, hunks }
}

export interface DiffRequest {
  readonly path: string
  readonly staged: boolean
  readonly from: string | null
}

export async function isUntracked(tool: GitTool, root: string, file: string): Promise<boolean> {
  const listed = await tool.check(root, ['ls-files', '-z', '--others', '--exclude-standard', '--', file])
  return listed.stdout.toString('utf8').split('\0').includes(file)
}

export async function readNewFile(tool: GitTool, root: string, file: string, maxBytes: number): Promise<ReturnType<typeof parseUnifiedDiff> & { readonly truncated: boolean }> {
  const outcome = await tool.run(root, [...DIFF_ARGS, '--no-index', '--', '/dev/null', file], { maxOutputBytes: maxBytes })
  if (outcome.exitCode !== 0 && outcome.exitCode !== 1 && !outcome.overflowed) throw new ContractError('GIT_FAILED', firstLineOf(outcome.stderr) || 'git diff --no-index 失败', { path: file })
  return { ...parseUnifiedDiff(outcome.stdout.toString('utf8')), truncated: outcome.overflowed }
}

export async function readDiff(tool: GitTool, root: string, request: DiffRequest): Promise<GitDiff> {
  const base = { path: request.path, from: request.from, staged: request.staged }
  if (!request.staged && request.from === null && (await isUntracked(tool, root, request.path))) {
    return { ...base, untracked: true, ...(await readNewFile(tool, root, request.path, GIT_DIFF_MAX_BYTES)) }
  }
  const args = [...DIFF_ARGS, ...(request.staged ? ['--cached'] : []), ...(request.from === null ? ['--no-renames'] : ['-M']), '--', ...(request.from === null ? [] : [request.from]), request.path]
  const outcome = await tool.check(root, args, { maxOutputBytes: GIT_DIFF_MAX_BYTES })
  return { ...base, untracked: false, ...parseUnifiedDiff(outcome.stdout.toString('utf8')), truncated: outcome.overflowed }
}

export async function readOriginal(tool: GitTool, root: string, file: string, version: 'head' | 'index'): Promise<GitOriginal> {
  const base = { path: file, version }
  const missing = { ...base, exists: false, bytes: 0, binary: false, text: null, truncated: false }
  const resolved = await tool.run(root, ['rev-parse', '--verify', '--quiet', `${version === 'head' ? 'HEAD' : ':0'}:${file}`])
  if (resolved.exitCode !== 0) return missing
  const oid = resolved.stdout.toString('utf8').trim()
  if ((await tool.check(root, ['cat-file', '-t', oid])).stdout.toString('utf8').trim() !== 'blob') return missing
  const bytes = Number((await tool.check(root, ['cat-file', '-s', oid])).stdout.toString('utf8').trim())
  const content = await tool.check(root, ['cat-file', 'blob', oid], { maxOutputBytes: GIT_TEXT_MAX_BYTES })
  const head = content.stdout
  if (head.subarray(0, GIT_BINARY_SNIFF_BYTES).includes(0)) return { ...base, exists: true, bytes, binary: true, text: null, truncated: false }
  const truncated = bytes > head.length
  const text = head.toString('utf8')
  return { ...base, exists: true, bytes, binary: false, text: truncated ? text.replace(/�+$/, '') : text, truncated }
}
