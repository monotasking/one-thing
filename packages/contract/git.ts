import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const GIT_STATUS_MAX_ENTRIES = 10_000
export const GIT_STATUS_TIMEOUT_MS = 60_000
export const GIT_DIFF_MAX_BYTES = 16 * 1024 * 1024
export const GIT_TEXT_MAX_BYTES = 256 * 1024
export const GIT_PICTURE_MAX_BYTES = 32 * 1024 * 1024
export const GIT_BINARY_SNIFF_BYTES = 8192
export const GIT_NUMSTAT_BINARY_SNIFF_BYTES = 8000
export const GIT_UNTRACKED_COUNT_BUDGET_BYTES = 32 * 1024 * 1024
export const GIT_LOG_PAGE = 200
export const GIT_LOG_MAX_PAGE = 1000
export const GIT_REFS_MAX = 5000
export const GIT_AUTHORS_MAX = 500
export const GIT_CONTAINING_MAX = 50
export const GIT_CHANGES_MAX_FILES = 5000
export const GIT_PATCH_MAX_BYTES = 2 * 1024 * 1024
export const GIT_SUBJECT_MAX_CHARS = 300
export const GIT_MESSAGE_MAX_CHARS = 64 * 1024
export const GIT_HISTORY_TIMEOUT_MS = 60_000
export const GIT_SWITCH_TIMEOUT_MS = 10 * 60_000
export const GIT_WORKTREE = 'worktree'

export const gitChangeSchema = z.enum(['modified', 'added', 'deleted', 'renamed', 'copied', 'typechange'])

export type GitChange = z.infer<typeof gitChangeSchema>

export const gitConflictSchema = z.enum(['both-modified', 'both-added', 'both-deleted', 'added-by-us', 'added-by-them', 'deleted-by-us', 'deleted-by-them'])

export type GitConflict = z.infer<typeof gitConflictSchema>

export const gitLineCountSchema = z.object({ added: z.number(), deleted: z.number(), binary: z.boolean() })

export type GitLineCount = z.infer<typeof gitLineCountSchema>

export const gitLineTotalSchema = z.object({ files: z.number(), added: z.number(), deleted: z.number(), binaryFiles: z.number(), uncountedFiles: z.number() })

export type GitLineTotal = z.infer<typeof gitLineTotalSchema>

export const gitStatusEntrySchema = z.object({
  path: z.string(),
  from: z.string().nullable(),
  staged: gitChangeSchema.nullable(),
  unstaged: gitChangeSchema.nullable(),
  conflict: gitConflictSchema.nullable(),
  untracked: z.boolean(),
  submodule: z.boolean(),
  stagedLines: gitLineCountSchema.nullable().optional(),
  unstagedLines: gitLineCountSchema.nullable().optional(),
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
  lineTotals: z.object({ staged: gitLineTotalSchema, unstaged: gitLineTotalSchema }).optional(),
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
  version: z.string(),
  exists: z.boolean(),
  bytes: z.number(),
  binary: z.boolean(),
  text: z.string().nullable(),
  truncated: z.boolean(),
})

export type GitOriginal = z.infer<typeof gitOriginalSchema>

export const gitOriginalBytesSchema = z.object({
  path: z.string(),
  version: z.string(),
  exists: z.boolean(),
  bytes: z.number(),
  data: z.string().nullable(),
})

export type GitOriginalBytes = z.infer<typeof gitOriginalBytesSchema>

const repoPath = z.string().min(1)

const sessionId = z.string().min(1)

const OID = '[0-9a-f]{40}(?:[0-9a-f]{24})?'
const REF = 'refs/(?:heads|remotes|tags)/.+'

export const gitOidSchema = z.string().regex(new RegExp(`^${OID}$`))

const gitVersion = z.union([z.enum(['head', 'index']), gitOidSchema])

export const gitRevisionSchema = z.string().regex(new RegExp(`^(?:HEAD|${OID}|${REF})$`))

export const gitBranchRefSchema = z.string().regex(/^refs\/(?:heads|remotes\/[^/]+)\/.+$/)

export const gitTargetSchema = z.union([z.literal(GIT_WORKTREE), gitRevisionSchema])

export const gitRefSchema = z.object({
  ref: z.string(),
  name: z.string(),
  kind: z.enum(['branch', 'remote', 'tag']),
  oid: gitOidSchema,
  upstream: z.string().nullable(),
  ahead: z.number().nullable(),
  behind: z.number().nullable(),
  upstreamGone: z.boolean(),
  committedAt: z.number().nullable(),
  worktree: z.string().nullable(),
  merged: z.boolean(),
})

export type GitRef = z.infer<typeof gitRefSchema>

export const gitRefsSchema = z.object({
  root: z.string(),
  head: z.object({ branch: z.string().nullable(), oid: gitOidSchema.nullable() }),
  main: z.string().nullable(),
  refs: z.array(gitRefSchema),
  truncated: z.boolean(),
})

export type GitRefs = z.infer<typeof gitRefsSchema>

export const gitCommitRowSchema = z.object({
  oid: gitOidSchema,
  parents: z.array(gitOidSchema),
  subject: z.string(),
  author: z.string(),
  authoredAt: z.number(),
  committedAt: z.number(),
})

export type GitCommitRow = z.infer<typeof gitCommitRowSchema>

export const gitLogSchema = z.object({ commits: z.array(gitCommitRowSchema), next: z.number().nullable() })

export type GitLog = z.infer<typeof gitLogSchema>

export const gitLogFilterSchema = z.object({
  ref: gitRevisionSchema.optional(),
  search: z.string().max(500).optional(),
  author: z.string().max(500).optional(),
  since: z.number().optional(),
  until: z.number().optional(),
  path: repoPath.optional(),
})

export type GitLogFilter = z.infer<typeof gitLogFilterSchema>

export const gitCommitSchema = gitCommitRowSchema.extend({
  message: z.string(),
  messageTruncated: z.boolean(),
  authorEmail: z.string(),
  committer: z.string(),
  containedIn: z.array(z.string()),
  containedInTruncated: z.boolean(),
})

export type GitCommit = z.infer<typeof gitCommitSchema>

export const gitChangedFileSchema = z.object({
  path: z.string(),
  from: z.string().nullable(),
  change: gitChangeSchema,
  lines: gitLineCountSchema.nullable(),
})

export type GitChangedFile = z.infer<typeof gitChangedFileSchema>

export const gitChangesSchema = z.object({
  base: gitOidSchema.nullable(),
  target: z.union([z.literal(GIT_WORKTREE), gitOidSchema]),
  files: z.array(gitChangedFileSchema),
  truncated: z.boolean(),
})

export type GitChanges = z.infer<typeof gitChangesSchema>

export const gitPatchSchema = z.object({
  path: z.string(),
  from: z.string().nullable(),
  binary: z.boolean(),
  hunks: z.array(gitHunkSchema),
  truncated: z.boolean(),
})

export type GitPatch = z.infer<typeof gitPatchSchema>

export const gitContract = defineContract('git', `git:会话工作目录所在仓库的 status、diff、改动之前的全文,提交历史(log / commit / changes / patch)、分支与标签(refs),外加两件写操作:切换分支、新建分支。调系统装的 git,找不到能用的(macOS 上只有 /usr/bin/git 那个会弹安装框的占位程序也算没有)答 GIT_UNAVAILABLE,绝不弹框;查询跑 git 时不写仓库(GIT_OPTIONAL_LOCKS=0,git diff 不认它所以另带 diff.autoRefreshIndex=false)、不跑仓库配置里的外部程序(core.fsmonitor 关、diff 不走外部 diff 与 textconv、历史不验签名)。两件写操作和用户在终端里敲 git switch 一样,会跑仓库的钩子与过滤器。status 与分支每一轮结束刷一次(这个会话的工作目录),变了就发 git.changed;界面也能 refresh 手动刷;不监听文件。路径一律相对仓库根、用 /。`, {
  commands: {
    switchBranch: {
      description: '切换到一个分支。ref 是全名:refs/heads/x 直接切;refs/remotes/远程/x 切到本地同名分支,本地没有就建一个跟踪它的。没提交的改动能带过去就带过去(和 git switch 一样),会被盖掉就一个文件都不动、答 LOCAL_CHANGES(details.files 是哪些文件);分支已经在别的工作树里检出答 BRANCH_IN_USE(details.worktree 是那个目录)。答切完之后的 refs',
      input: z.object({ sessionId, ref: gitBranchRefSchema }),
      output: gitRefsSchema,
    },
    createBranch: {
      description: '从一个提交、分支或标签新建本地分支(不设上游);switch 缺省真 = 建好就切过去。名字不合 git 的规矩答 INVALID_BRANCH_NAME,已经有了答 BRANCH_EXISTS,切过去会盖掉没提交的改动答 LOCAL_CHANGES(这时分支也不建)。答做完之后的 refs',
      input: z.object({ sessionId, name: z.string().min(1).max(255), from: gitRevisionSchema, switch: z.boolean().optional() }),
      output: gitRefsSchema,
    },
  },
  queries: {
    refs: {
      description: `本地分支、远程分支与标签,每条 { ref(全名), name(短名), kind, oid(标签答它指着的提交), upstream(上游的全名), ahead / behind(相对上游,没有上游为 null), upstreamGone(上游已经没了), committedAt(那个提交的提交时间,毫秒), worktree(在哪个目录里检出着,没有为 null), merged(已经整个并进主分支) }。head 是当前分支的全名(游离为 null)与提交(还没有提交为 null)。main 是主分支的全名:远程 HEAD 指着的那个分支的本地同名分支,没有就 main、master;都没有为 null。远程的 HEAD 不列。最多 ${GIT_REFS_MAX} 条(truncated)`,
      input: z.object({ sessionId }),
      output: gitRefsSchema,
    },
    log: {
      description: `提交历史,子提交一定排在父提交前面(--topo-order),一页 limit 条(缺省 ${GIT_LOG_PAGE}、最多 ${GIT_LOG_MAX_PAGE}),下一页把 next 当 skip 传回来,null 是到底了。ref 不给 = HEAD 加全部本地分支、远程分支与标签(别的工具放在 refs/ 其他地方的不算)。筛选可以一起给:search 按字面找提交说明(不分大小写),是一个提交号(至少 4 位)时那个提交排在最前;author 按字面找作者名或邮箱;since / until 是毫秒,按提交时间;path 只留动过这个文件或目录的提交。每条 { oid, parents, subject(最多 ${GIT_SUBJECT_MAX_CHARS} 字), author, authoredAt, committedAt }`,
      input: gitLogFilterSchema.extend({ sessionId, skip: z.number().int().min(0).optional(), limit: z.number().int().min(1).max(GIT_LOG_MAX_PAGE).optional() }),
      output: gitLogSchema,
    },
    authors: {
      description: `log 不带筛选能看到的提交是谁写的,提交多的在前,最多 ${GIT_AUTHORS_MAX} 个`,
      input: z.object({ sessionId }),
      output: z.object({ authors: z.array(z.string()) }),
    },
    commit: {
      description: `一个提交的说明全文、作者、提交者,以及哪些本地与远程分支包含它(containedIn 是短名,最多 ${GIT_CONTAINING_MAX} 个)。改了哪些文件问 changes`,
      input: z.object({ sessionId, oid: gitOidSchema }),
      output: gitCommitSchema,
    },
    changes: {
      description: `一段改动动了哪些文件。只给 target = 这个提交相对它第一个父提交(第一个提交就是全部新加);target 是 ${GIT_WORKTREE} = 没提交的改动相对 HEAD(暂存没暂存的合在一起,没跟踪的算新加)。再给 from = 从 from 与 target 分开的地方起算,target 这一边改了什么(git diff from...target)。base 是实际比的那个提交,patch 要带着它。每个文件 { path, from(改名、复制的原路径), change, lines(增删行数,没数的为 null) },最多 ${GIT_CHANGES_MAX_FILES} 个(truncated)`,
      input: z.object({ sessionId, target: gitTargetSchema, from: gitRevisionSchema.optional() }),
      output: gitChangesSchema,
    },
    patch: {
      description: `changes 里一个文件的 diff,hunk 的形状同 diff。base 与 target 照 changes 答的给,from 是那个文件的原路径(改名、复制时)。输出超过 ${GIT_PATCH_MAX_BYTES / 1024 / 1024}MB 只给前面那些 hunk(truncated)`,
      input: z.object({ sessionId, base: gitOidSchema.nullable(), target: z.union([z.literal(GIT_WORKTREE), gitOidSchema]), path: repoPath, from: repoPath.optional() }),
      output: gitPatchSchema,
    },
    status: {
      description: `仓库的 status,和 git status --porcelain=v2 --branch --untracked-files=all 一条对一条:每个文件一条 { path, from(改名、复制的原路径), staged(暂存区相对 HEAD 的改动), unstaged(工作区相对暂存区的改动), conflict(冲突的种类,这时 staged / unstaged 为 null), untracked, submodule };branch { head(分支名,游离 HEAD 为 null), oid(新仓库还没有提交为 null), upstream, ahead, behind }。root 是仓库根的绝对路径,workdir 是会话工作目录相对仓库根的路径(就在根上是空串)。答的是最近一次刷的结果(refreshedAt):还没刷过就当场刷,refresh: true 当场重刷;一轮结束时自动刷。最多 ${GIT_STATUS_MAX_ENTRIES} 条(truncated)。行数:每条带 stagedLines(暂存区相对 HEAD,git diff --cached --numstat 那一行)与 unstagedLines(工作区相对暂存区,git diff --numstat 那一行),{ added, deleted, binary },二进制(git 答 - -)binary 为真、added / deleted 为 0;那一侧没有改动为 null;冲突的文件两侧都是 null、不进合计;改名、复制按新路径对上(git 自己的改名检测,和 status 同一套设置)。没跟踪的文件按 git 对新文件的习惯数在 unstagedLines:整个文件算新加(和 git diff --no-index /dev/null 文件、git add -N 之后的 git diff 一样)—— 行数 = 换行符个数,最后一行没有换行也算一行,空文件 0 行;前 ${GIT_NUMSTAT_BINARY_SNIFF_BYTES} 字节里有 0 字节算二进制;符号链接算 1 行(git 存的是链接指着的那条路径);不过 .gitattributes 与过滤器。一次 status 最多读 ${GIT_UNTRACKED_COUNT_BUDGET_BYTES / 1024 / 1024}MB 没跟踪的文件(按 entries 的先后记账,剩下的额度放不下的那个不读,后面放得下的照读),没读的、权限表敏感区里的(~/.ssh 这类,不打开)、断了的链接,unstagedLines 为 null。lineTotals { staged, unstaged } 是 entries 里列出来的这些的合计:files(数了的文件个数)、added、deleted、binaryFiles、uncountedFiles(那一侧有改动却没数的:没读的没跟踪文件、git 没给 numstat 的);unstaged 含没跟踪的。两侧各算各的,同一行先暂存再改回去会两侧都数,所以两侧相加不等于相对 HEAD 的净改动。新后端总是给这三格(类型上可缺只为让手写这份形状的旧代码照样编过);行数也算进「变了」,改动的行数变了照样发 git.changed`,
      input: z.object({ sessionId: z.string().min(1), refresh: z.boolean().optional() }),
      output: gitStatusSchema,
    },
    diff: {
      description: `一个文件的 diff,和 git diff 的 hunk 一一对应:staged 缺省 false = 工作区相对暂存区(没跟踪的文件当成整个新加,和 git diff --no-index /dev/null 一样);true = 暂存区相对 HEAD。改名要带上 from(status 里那一条的 from)才按改名比,不带就是新加。每个 hunk 带 oldStart / oldLines / newStart / newLines、@@ 后面那段 section 与逐行 { kind: context | add | delete, text, oldLine, newLine, noNewlineAtEnd };二进制文件 binary 为真、没有 hunk;输出超过 ${GIT_DIFF_MAX_BYTES / 1024 / 1024}MB 只给前面那些 hunk(truncated)。按当时的文件现算,不走缓存`,
      input: z.object({ sessionId: z.string().min(1), path: repoPath, staged: z.boolean().optional(), from: repoPath.optional() }),
      output: gitDiffSchema,
    },
    original: {
      description: `一个文件某一版的全文,给界面做整文件对照:version 缺省 head = HEAD 里那一版,index = 暂存区里那一版(冲突中的文件暂存区没有这一版),或者一个提交的完整 oid = 那个提交里的那一版(没有这个提交答 REVISION_NOT_FOUND)。path 是那一版里的路径(改名的给原来的名字)。那一版里没有这个文件 exists 为假;二进制(前 ${GIT_BINARY_SNIFF_BYTES} 字节里有 0 字节)只答字节数;文本最多给前 ${GIT_TEXT_MAX_BYTES / 1024}KB(truncated)。读的是仓库里存的原样内容,不过 git 的过滤器(换行转换、LFS 之类不跑)`,
      input: z.object({ sessionId: z.string().min(1), path: repoPath, version: gitVersion.optional() }),
      output: gitOriginalSchema,
    },
    originalBytes: {
      description: `和 original 同一版文件的原样字节(base64),给界面并排看图片的前后两版:version 与 path 的规矩同 original。那一版里没有这个文件 exists 为假、data 为 null;超过 ${GIT_PICTURE_MAX_BYTES / 1024 / 1024}MB 不给内容,exists 为真、data 为 null、bytes 是真实大小。不认格式,是不是图片由界面按文件名判`,
      input: z.object({ sessionId: z.string().min(1), path: repoPath, version: gitVersion.optional() }),
      output: gitOriginalBytesSchema,
    },
  },
  signals: {
    'git.changed': { description: '一个会话的一轮结束(或手动刷)之后,它工作目录所在仓库的 status 或者分支、标签和上一次刷的不一样了;切换、新建分支之后也发', payload: z.object({ sessionId: z.string(), root: z.string() }), recover: 'status' },
  },
  errors: {
    SESSION_NOT_FOUND: '没有这个会话',
    NO_WORKDIR: 'chat 会话没有工作目录',
    WORKDIR_NOT_FOUND: '会话记着的工作目录不在了',
    NOT_A_REPO: '工作目录不在任何 git 仓库里',
    GIT_UNAVAILABLE: '这台机器没有能用的 git(macOS 上只有 /usr/bin/git 占位程序、没装命令行开发者工具也算)',
    GIT_FAILED: 'git 自己报错了(比如仓库属主不对的 dubious ownership、超时),message 是 git 说的第一行',
    REVISION_NOT_FOUND: '没有这个提交、分支或标签',
    BRANCH_EXISTS: '已经有同名的本地分支',
    BRANCH_IN_USE: '这个分支已经在别的工作树里检出,details.worktree 是那个目录',
    INVALID_BRANCH_NAME: '分支名不合 git 的规矩',
    LOCAL_CHANGES: '没提交的改动会被盖掉,git 没有切换,details.files 是哪些文件',
    INVALID_PATH: '路径要相对仓库根、用 /,不能是绝对路径、不能带 ..',
  },
})

export type GitContract = typeof gitContract
