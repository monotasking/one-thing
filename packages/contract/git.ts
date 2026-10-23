import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const GIT_STATUS_MAX_ENTRIES = 10_000
export const GIT_STATUS_TIMEOUT_MS = 60_000
export const GIT_DIFF_MAX_BYTES = 16 * 1024 * 1024
export const GIT_TEXT_MAX_BYTES = 256 * 1024
export const GIT_BINARY_SNIFF_BYTES = 8192

export const gitChangeSchema = z.enum(['modified', 'added', 'deleted', 'renamed', 'copied', 'typechange'])

export type GitChange = z.infer<typeof gitChangeSchema>

export const gitConflictSchema = z.enum(['both-modified', 'both-added', 'both-deleted', 'added-by-us', 'added-by-them', 'deleted-by-us', 'deleted-by-them'])

export type GitConflict = z.infer<typeof gitConflictSchema>

export const gitStatusEntrySchema = z.object({
  path: z.string(),
  from: z.string().nullable(),
  staged: gitChangeSchema.nullable(),
  unstaged: gitChangeSchema.nullable(),
  conflict: gitConflictSchema.nullable(),
  untracked: z.boolean(),
  submodule: z.boolean(),
})

export type GitStatusEntry = z.infer<typeof gitStatusEntrySchema>

export const gitBranchSchema = z.object({
  head: z.string().nullable(),
  oid: z.string().nullable(),
  upstream: z.string().nullable(),
  ahead: z.number().nullable(),
  behind: z.number().nullable(),
})

export type GitBranch = z.infer<typeof gitBranchSchema>

export const gitStatusSchema = z.object({
  root: z.string(),
  workdir: z.string(),
  branch: gitBranchSchema,
  entries: z.array(gitStatusEntrySchema),
  truncated: z.boolean(),
  refreshedAt: z.number(),
})

export type GitStatus = z.infer<typeof gitStatusSchema>

export const gitDiffLineSchema = z.object({
  kind: z.enum(['context', 'add', 'delete']),
  text: z.string(),
  oldLine: z.number().nullable(),
  newLine: z.number().nullable(),
  noNewlineAtEnd: z.boolean(),
})

export type GitDiffLine = z.infer<typeof gitDiffLineSchema>

export const gitHunkSchema = z.object({
  oldStart: z.number(),
  oldLines: z.number(),
  newStart: z.number(),
  newLines: z.number(),
  section: z.string(),
  lines: z.array(gitDiffLineSchema),
})

export type GitHunk = z.infer<typeof gitHunkSchema>

export const gitDiffSchema = z.object({
  path: z.string(),
  from: z.string().nullable(),
  staged: z.boolean(),
  untracked: z.boolean(),
  binary: z.boolean(),
  hunks: z.array(gitHunkSchema),
  truncated: z.boolean(),
})

export type GitDiff = z.infer<typeof gitDiffSchema>

export const gitOriginalSchema = z.object({
  path: z.string(),
  version: z.enum(['head', 'index']),
  exists: z.boolean(),
  bytes: z.number(),
  binary: z.boolean(),
  text: z.string().nullable(),
  truncated: z.boolean(),
})

export type GitOriginal = z.infer<typeof gitOriginalSchema>

const repoPath = z.string().min(1)

export const gitContract = defineContract('git', `git(只读):会话工作目录所在仓库的 status、某个文件的 diff(结构化的 hunk)、某个文件改动之前的全文(HEAD 或暂存区那一版)。调系统装的 git,找不到能用的(macOS 上只有 /usr/bin/git 那个会弹安装框的占位程序也算没有)答 GIT_UNAVAILABLE,绝不弹框;跑 git 时不写仓库(GIT_OPTIONAL_LOCKS=0)、不跑仓库配置里的外部程序(core.fsmonitor 关、diff 不走外部 diff 与 textconv)。status 每一轮结束刷一次(这个会话的工作目录),变了就发 git.changed;界面也能 refresh 手动刷;不监听文件。路径一律相对仓库根、用 /。`, {
  commands: {},
  queries: {
    status: {
      description: `仓库的 status,和 git status --porcelain=v2 --branch --untracked-files=all 一条对一条:每个文件一条 { path, from(改名、复制的原路径), staged(暂存区相对 HEAD 的改动), unstaged(工作区相对暂存区的改动), conflict(冲突的种类,这时 staged / unstaged 为 null), untracked, submodule };branch { head(分支名,游离 HEAD 为 null), oid(新仓库还没有提交为 null), upstream, ahead, behind }。root 是仓库根的绝对路径,workdir 是会话工作目录相对仓库根的路径(就在根上是空串)。答的是最近一次刷的结果(refreshedAt):还没刷过就当场刷,refresh: true 当场重刷;一轮结束时自动刷。最多 ${GIT_STATUS_MAX_ENTRIES} 条(truncated)`,
      input: z.object({ sessionId: z.string().min(1), refresh: z.boolean().optional() }),
      output: gitStatusSchema,
    },
    diff: {
      description: `一个文件的 diff,和 git diff 的 hunk 一一对应:staged 缺省 false = 工作区相对暂存区(没跟踪的文件当成整个新加,和 git diff --no-index /dev/null 一样);true = 暂存区相对 HEAD。改名要带上 from(status 里那一条的 from)才按改名比,不带就是新加。每个 hunk 带 oldStart / oldLines / newStart / newLines、@@ 后面那段 section 与逐行 { kind: context | add | delete, text, oldLine, newLine, noNewlineAtEnd };二进制文件 binary 为真、没有 hunk;输出超过 ${GIT_DIFF_MAX_BYTES / 1024 / 1024}MB 只给前面那些 hunk(truncated)。按当时的文件现算,不走缓存`,
      input: z.object({ sessionId: z.string().min(1), path: repoPath, staged: z.boolean().optional(), from: repoPath.optional() }),
      output: gitDiffSchema,
    },
    original: {
      description: `一个文件改动之前的全文,给界面做整文件对照:version 缺省 head = HEAD 里那一版,index = 暂存区里那一版(冲突中的文件暂存区没有这一版)。path 是那一版里的路径(改名的给原来的名字)。那一版里没有这个文件 exists 为假;二进制(前 ${GIT_BINARY_SNIFF_BYTES} 字节里有 0 字节)只答字节数;文本最多给前 ${GIT_TEXT_MAX_BYTES / 1024}KB(truncated)。读的是仓库里存的原样内容,不过 git 的过滤器(换行转换、LFS 之类不跑)`,
      input: z.object({ sessionId: z.string().min(1), path: repoPath, version: z.enum(['head', 'index']).optional() }),
      output: gitOriginalSchema,
    },
  },
  signals: {
    'git.changed': { description: '一个会话的一轮结束(或手动刷)之后,它工作目录所在仓库的 status 和上一次刷的不一样了', payload: z.object({ sessionId: z.string(), root: z.string() }), recover: 'status' },
  },
  errors: {
    SESSION_NOT_FOUND: '没有这个会话',
    NO_WORKDIR: 'chat 会话没有工作目录',
    WORKDIR_NOT_FOUND: '会话记着的工作目录不在了',
    NOT_A_REPO: '工作目录不在任何 git 仓库里',
    GIT_UNAVAILABLE: '这台机器没有能用的 git(macOS 上只有 /usr/bin/git 占位程序、没装命令行开发者工具也算)',
    GIT_FAILED: 'git 自己报错了(比如仓库属主不对的 dubious ownership、超时),message 是 git 说的第一行',
    INVALID_PATH: '路径要相对仓库根、用 /,不能是绝对路径、不能带 ..',
  },
})

export type GitContract = typeof gitContract
