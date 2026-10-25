import { z } from 'zod'
import { defineContract } from './contract-define.js'
import { pickMatchSchema } from './shapes.js'

export const WORKSPACE_FILES_MAX = 100_000
export const WORKSPACE_FILES_TTL_MS = 5_000
export const WORKSPACE_TEXT_MAX_BYTES = 256 * 1024
export const WORKSPACE_BINARY_SNIFF_BYTES = 8192
export const WORKSPACE_IMAGE_MAX_BYTES = 32 * 1024 * 1024
export const WORKSPACE_ALWAYS_SKIPPED: readonly string[] = ['.git', '.hg', '.svn', 'node_modules', '__pycache__', '.venv', '.DS_Store']
export const WORKSPACE_TREE_SKIPPED: readonly string[] = ['.git', 'node_modules']
export const WORKSPACE_DIR_ENTRIES_MAX = 10_000
export const WORKSPACE_FILE_TEXT_DEFAULT_BYTES = 1024 * 1024
export const WORKSPACE_FILE_TEXT_MAX_BYTES = 20 * 1024 * 1024
export const WORKSPACE_DIR_WATCHES_MAX = 1000
export const WORKSPACE_DIR_WATCH_SETTLE_MS = 100

export const workspaceFileSchema = z.object({ path: z.string(), match: pickMatchSchema.optional() })

export type WorkspaceFile = z.infer<typeof workspaceFileSchema>

export const workspaceImageMimeSchema = z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

export const workspaceCodingDirSchema = z.object({ path: z.string(), addedAt: z.number().nullable(), sessions: z.number(), activeAt: z.number() })

export type WorkspaceCodingDir = z.infer<typeof workspaceCodingDirSchema>

export const workspaceDirEntrySchema = z.object({
  name: z.string(),
  path: z.string(),
  kind: z.enum(['file', 'directory', 'symlink', 'other']),
  linkTarget: z.enum(['file', 'directory', 'other', 'missing']).nullable(),
  bytes: z.number().nullable(),
  modifiedMs: z.number().nullable(),
})

export type WorkspaceDirEntry = z.infer<typeof workspaceDirEntrySchema>

export const workspaceDirListingSchema = z.object({ path: z.string(), entries: z.array(workspaceDirEntrySchema), truncated: z.boolean() })

export type WorkspaceDirListing = z.infer<typeof workspaceDirListingSchema>

const sessionPath = z.object({ sessionId: z.string().min(1), path: z.string().min(1) })

const absolutePath = z.object({ path: z.string().min(1) })

const TREE_RULE = '这几条按绝对路径说话,不要会话、不限于工作目录(最近打开的目录、接入的目录都行),给界面的文件树与查看器用;path 必须是绝对路径(PATH_NOT_ABSOLUTE;~ 与相对路径由客户端自己解析),按字面归一(去掉结尾的 / 与中间的 . / ..,不解符号链接),答出来的路径都是在这个字面路径下拼的'

const codingDirInput = z.object({ spaceId: z.string().min(1).optional(), path: z.string().min(1) })

const codingDirsOutput = z.object({ items: z.array(workspaceCodingDirSchema) })

const CODING_DIRS_RULE = '清单 = 用户手动加的目录 + 这个空间里有会话的工作目录(没删、没归档的 coding 与 project 会话;项目里的线程、chat 会话不算),减去移除时记成隐藏的;路径一律按绝对路径归一(去掉结尾的 / 与中间的 . / ..,不解符号链接),同一个目录只出现一次。每项:path、addedAt(手动加的时刻,不是手动加的为 null)、sessions(这个目录里算数的会话个数)、activeAt(这些会话最近一次更新与 addedAt 里大的);按 activeAt 新的在前、同时的按 path。清单存在空间自己的扩展文件里,删空间跟着删,复制空间不拷'

export const workspaceContract = defineContract('workspace', '工作区:列会话工作目录里的文件(跳过 .gitignore 写的与 .git、node_modules 这类目录),按列表挑选挑(@文件);读工作目录里的文本与图片;读会话里附件记录指着的那个文件(附件预览);编程模式按工作目录分组时的目录清单(按空间分,用户能手动加一个目录、从列表移除一个目录);文件树:按绝对路径一层一层列目录、读文件给查看器(文本与图片)、看一条路径的种类大小与修改时间、同目录改名、订阅一个目录的变化(信号 workspace.dirChanged),外加家目录(客户端解析 ~ 用)。工作目录按会话定(线程是项目的),chat 会话没有工作目录;文件树那几条不要会话。', {
  commands: {
    rename: {
      description: `同一个目录里改名:把 path 那个文件、目录或符号链接(链接本身,不是它指着的)改叫 name,答改完的路径。name 只是名字:空的、带 / 或 \\0 的、. 与 .. 答 INVALID_NAME;和原来一样就什么都不做照样答。同一个目录里已经有这个名字答 TARGET_EXISTS,绝不覆盖(只差大小写、指同一个文件的改名放行,不分大小写的盘上就是这样改大小写);path 那里没有东西答 PATH_NOT_FOUND;源(它自己的位置,或符号链接指着的地方)或目标(解开上一级目录的符号链接后)落在权限表的敏感区里答 PATH_SENSITIVE;系统不让改(没有权限、被占用之类)答 RENAME_FAILED。检查与改名之间别人抢先建了同名文件的那一下不归这里管(系统的 rename 会盖掉)。改完那个目录上的文件表(files 的缓存)作废。${TREE_RULE}`,
      input: absolutePath.extend({ name: z.string() }),
      output: z.object({ path: z.string() }),
    },
    watchDir: {
      description: `订阅一个目录的变化:这一层的条目有增删改(listDir 会答得不一样:名字、种类、大小、修改时间,或者目录本身没了)就发信号 workspace.dirChanged { path },约 ${WORKSPACE_DIR_WATCH_SETTLE_MS}ms 收一批、一批最多一条;只看这一层,不看更深的。答 watchId(退订用它)与归一后的 path(信号里就是这个 path)。界面的接法:先 watchDir、答了之后再 listDir,中间漏不了;后端重启后订阅全没了(流上的 ready 换了 pid),要重订。同一个目录订几次只监听一份,最后一个 unwatchDir 了才停;macOS 上刚建好的监听可能丢事件、进程里加减别的监听时也可能丢(B31),所以每次加减订阅之后过 ${WORKSPACE_DIR_WATCH_SETTLE_MS}ms 把订着的目录全部重读一遍、和上一次对,变了照样发信号。目录不在、不是目录、在敏感区里、读不出来,和 listDir 同一套错误码,不订;订着的已经有 ${WORKSPACE_DIR_WATCHES_MAX} 个答 TOO_MANY_WATCHES。${TREE_RULE}`,
      input: absolutePath,
      output: z.object({ watchId: z.string(), path: z.string() }),
    },
    unwatchDir: {
      description: '退订 watchDir 答的那个 watchId;这个目录没人订了就停掉监听。不认识的 watchId(退订过的、后端重启前的)答 removed false,不报错',
      input: z.object({ watchId: z.string().min(1) }),
      output: z.object({ removed: z.boolean() }),
    },
    addCodingDir: {
      description: `往一个空间(spaceId 不给是缺省空间 default)的编程目录清单里手动加一个目录,没有会话也显示。path 必须是存在的目录的绝对路径(DIR_NOT_ABSOLUTE / DIR_NOT_FOUND;~ 与相对路径由客户端自己解析);解开符号链接后落在权限表的敏感区里(~/.ssh、~/.aws、钥匙串、浏览器资料、本后端的 store 这类,和 AI 的读权限同一张名单)答 DIR_SENSITIVE;都不记。同一个目录加两次只算一次(addedAt 是第一次的);之前移除时记成隐藏的,加回来就不再隐藏。答加完的整份清单。${CODING_DIRS_RULE}`,
      input: codingDirInput,
      output: codingDirsOutput,
    },
    removeCodingDir: {
      description: `从一个空间的编程目录清单里移除一个目录:只是不显示,不删会话、不碰磁盘上的目录。手动加的拿掉;这个目录里还有算数的会话时记成隐藏(记下此刻这个目录里有哪几个会话),否则下次又因为会话出现 —— 之后这个目录里出现不在那几个里的会话(新建的、换工作目录换进来的、取消归档的)就不再隐藏。path 要是绝对路径(DIR_NOT_ABSOLUTE),目录不在了也能移除;不在清单里的照样答。答移除后的整份清单。${CODING_DIRS_RULE}`,
      input: codingDirInput,
      output: codingDirsOutput,
    },
  },
  queries: {
    codingDirs: {
      description: `一个空间(spaceId 不给是缺省空间 default)的编程目录清单,给编程模式的会话列表按工作目录分组用。${CODING_DIRS_RULE}`,
      input: z.object({ spaceId: z.string().min(1).optional() }),
      output: codingDirsOutput,
    },
    files: {
      description: `列会话工作目录里的文件,路径相对工作目录、用 / 分隔。跳过:每一层 .gitignore 写的(嵌套的照 git 的规矩,深的说了算,! 能放回来;工作目录在 git 仓库里时,仓库根到工作目录之间各层的 .gitignore 与 .git/info/exclude 也算;不是 git 仓库的目录照样认它自己的 .gitignore)、名字是 ${WORKSPACE_ALWAYS_SKIPPED.join(' / ')} 的目录或文件、指向目录的符号链接、指到工作目录外面的符号链接、权限表的敏感区(~/.ssh、~/.aws、钥匙串、浏览器资料、本后端的 store 这类,和 AI 的读权限同一张名单;敏感区里的目录整个不进去,链接指进敏感区的也不列;工作目录本身就在敏感区里时一个文件都不列,sensitiveWorkdir 为真);列到 ${WORKSPACE_FILES_MAX} 个就停(truncated true)。给 query 就按列表挑选挑(规则见 picking.md:子序列模糊、中文认拼音),文件名挑得中的排在只有整条路径挑得中的前面,两组里各按命中档、匹配分、命中靠前、路径短、路径字典序排,每条带 match { tier, ranges }(ranges 是整条路径里的位置);不给 query 按路径字典序。limit 缺省 50、上限 200。文件表按工作目录缓存:${WORKSPACE_FILES_TTL_MS / 1000} 秒内复用,这个工作目录上的任何一个会话一轮结束就作废,给 refresh: true 当场重扫;答 files(文件表里一共几个)、truncated、sensitiveWorkdir、scannedAt(这张表是什么时候扫的)。敏感区只是不出现在挑选里:read / image 按完整路径照样读得到(权限只管 AI,不管人)`,
      input: z.object({ sessionId: z.string().min(1), query: z.string().optional(), limit: z.number().int().positive().optional(), refresh: z.boolean().optional() }),
      output: z.object({ items: z.array(workspaceFileSchema), files: z.number(), truncated: z.boolean(), sensitiveWorkdir: z.boolean(), scannedAt: z.number() }),
    },
    read: {
      description: `读工作目录里的一个文本文件。path 相对工作目录或是绝对路径,解析后(符号链接也解开)必须还在工作目录里(OUTSIDE_WORKDIR),敏感区里的也读(files 不列它们,人按路径要就给);二进制文件(前 ${WORKSPACE_BINARY_SNIFF_BYTES} 字节里有 0 字节,和 read 工具同一条规矩)答 NOT_TEXT;按 UTF-8 解,最多给前 ${WORKSPACE_TEXT_MAX_BYTES / 1024}KB(truncated true,bytes 是文件的总字节数)。.gitignore 里的文件照样读得到`,
      input: sessionPath,
      output: z.object({ path: z.string(), bytes: z.number(), text: z.string(), truncated: z.boolean() }),
    },
    image: {
      description: `读工作目录里的一张图片(路径规矩同 read),按文件头认 png / jpeg / gif / webp,别的答 NOT_AN_IMAGE;超过 ${WORKSPACE_IMAGE_MAX_BYTES / 1024 / 1024}MB 答 TOO_LARGE;data 是 base64`,
      input: sessionPath,
      output: z.object({ path: z.string(), mime: workspaceImageMimeSchema, bytes: z.number(), data: z.string() }),
    },
    attachment: {
      description: `附件预览:读会话里一条用户消息的第 index 个附件(从 0 数)记着的那个文件 —— 和模型看附件时一样按附件记录里的绝对路径读,不要求在工作目录里,chat 会话也行。kind 按记录的 mime 分:图片(png / jpeg / gif / webp)与 PDF(document)答 data(base64,超过 ${WORKSPACE_IMAGE_MAX_BYTES / 1024 / 1024}MB 答 TOO_LARGE),别的是文本、答 text(最多前 ${WORKSPACE_TEXT_MAX_BYTES / 1024}KB,truncated);changed:文件在发送之后被改过(字节数或 sha256 和记录的不一样);文件不在了答 ATTACHMENT_FILE_GONE。消息不在、已删或不是用户消息答 MESSAGE_NOT_FOUND,没有第 index 个附件答 ATTACHMENT_NOT_FOUND`,
      input: z.object({ sessionId: z.string().min(1), messageId: z.string().min(1), index: z.number().int().nonnegative() }),
      output: z.object({
        name: z.string(), mime: z.string(), bytes: z.number(), kind: z.enum(['text', 'image', 'document']),
        text: z.string().nullable(), data: z.string().nullable(), truncated: z.boolean(), changed: z.boolean(),
      }),
    },
    listDir: {
      description: `列一个目录这一层的条目(文件树按层懒加载用):每条 { name, path(在请求的路径下拼的绝对路径), kind(file / directory / symlink / other,符号链接如实标 symlink), linkTarget(符号链接指着的是 file / directory / other,链接断了是 missing,不是链接为 null), bytes 与 modifiedMs(跟着链接,读不到为 null) }。目录排前、各组按名字排(localeCompare),和原来的面板一样;名字是 ${WORKSPACE_TREE_SKIPPED.join(' / ')} 的不列,别的(点开头的、.gitignore 写到的)照列。权限表的敏感区(~/.ssh、~/.aws、钥匙串、浏览器资料、本后端的 store 这类,和 AI 的读权限同一张名单)里的条目不列(条目解开符号链接后在敏感区里也不列),请求的目录本身(解开符号链接后)在敏感区里答 DIR_SENSITIVE、不进去读;敏感区只是不出现在树里,readFile / readImage 按完整路径照样读得到(权限只管 AI,不管人)。一层最多 ${WORKSPACE_DIR_ENTRIES_MAX} 条(排好序的前这么多条,truncated true)。目录不在答 DIR_NOT_FOUND,是文件答 NOT_A_DIR,在但读不出来(没有权限,macOS 的隐私保护也这样)答 DIR_UNREADABLE。${TREE_RULE}`,
      input: absolutePath,
      output: workspaceDirListingSchema,
    },
    readFile: {
      description: `读一个文件给查看器:最多读前 maxBytes 字节(缺省 ${WORKSPACE_FILE_TEXT_DEFAULT_BYTES / 1024 / 1024}MB,超过 ${WORKSPACE_FILE_TEXT_MAX_BYTES / 1024 / 1024}MB 按 ${WORKSPACE_FILE_TEXT_MAX_BYTES / 1024 / 1024}MB),按 UTF-8 解;读到的不是全部 truncated 为真(截在半个字上时去掉那半个字),bytes 是文件的总字节数,要后面的就给大一点的 maxBytes 再读一次。二进制(读到的前 ${WORKSPACE_BINARY_SNIFF_BYTES} 字节里有 0 字节,或文件头是认得出的图片,和 read 同一条规矩)只答 binary true、text null,不报错。modifiedMs 是文件的修改时间。敏感区里的也读(树里不列,人按路径要就给)。没有这个文件答 FILE_NOT_FOUND,目录或别的答 NOT_A_FILE,打不开答 FILE_UNREADABLE。${TREE_RULE}`,
      input: absolutePath.extend({ maxBytes: z.number().int().positive().optional() }),
      output: z.object({ path: z.string(), bytes: z.number(), modifiedMs: z.number(), binary: z.boolean(), text: z.string().nullable(), truncated: z.boolean() }),
    },
    readImage: {
      description: `读一张图片给查看器(规矩同 image,只是按绝对路径):按文件头认 png / jpeg / gif / webp,别的答 NOT_AN_IMAGE(svg 是文本,用 readFile);超过 ${WORKSPACE_IMAGE_MAX_BYTES / 1024 / 1024}MB 答 TOO_LARGE;data 是 base64,modifiedMs 是修改时间;找不到、不是文件、打不开的错误码同 readFile。${TREE_RULE}`,
      input: absolutePath,
      output: z.object({ path: z.string(), mime: workspaceImageMimeSchema, bytes: z.number(), modifiedMs: z.number(), data: z.string() }),
    },
    stat: {
      description: `一条路径此刻是什么,给文件详情用:kind 跟着符号链接(file / directory / other),bytes 是字节数(目录是系统给的目录大小),modifiedMs 是修改时间。敏感区里的也答(树里不列,人按路径要就给,同 readFile)。路径上没有东西(链接断了也算)答 PATH_NOT_FOUND。${TREE_RULE}`,
      input: absolutePath,
      output: z.object({ path: z.string(), kind: z.enum(['file', 'directory', 'other']), bytes: z.number(), modifiedMs: z.number() }),
    },
    home: {
      description: '跑后端的那个用户的家目录(绝对路径)。文件树这几条与 addCodingDir 只收绝对路径、~ 由客户端自己解析,客户端拿这一条把 ~ 与 ~/… 展开;浏览器里的客户端自己不知道家目录在哪,只能问后端',
      input: z.object({}),
      output: z.object({ path: z.string() }),
    },
  },
  signals: {
    'workspace.dirChanged': { description: 'watchDir 订着的一个目录这一层变了(listDir 会答得不一样,或目录没了);path 是 watchDir 答的那个', payload: z.object({ path: z.string() }), recover: 'listDir' },
  },
  errors: {
    SESSION_NOT_FOUND: '没有这个会话',
    NO_WORKDIR: 'chat 会话没有工作目录',
    WORKDIR_NOT_FOUND: '会话记着的工作目录不在了(被删、改名或不是目录)',
    OUTSIDE_WORKDIR: '路径解析后(符号链接也解开)不在工作目录里',
    FILE_NOT_FOUND: '没有这个文件(read / image 是工作目录里没有它)',
    NOT_A_FILE: '这是目录或别的什么,不是普通文件',
    FILE_UNREADABLE: '文件在,但打不开(多半是没有权限)',
    NOT_TEXT: '二进制文件(前 8KB 里有 0 字节),不按文本读',
    NOT_AN_IMAGE: '不是 png / jpeg / gif / webp 图片(按文件头认)',
    TOO_LARGE: '超过上限:图片与 PDF 32MB',
    PATH_NOT_ABSOLUTE: '路径要给绝对路径;~ 与相对路径由客户端自己解析',
    PATH_NOT_FOUND: '路径上没有东西(rename 要改名的那个、stat 要看的那个)',
    PATH_SENSITIVE: '改名的源或目标落在权限表的敏感区里,不改',
    INVALID_NAME: '新名字不能是空的、不能带 / 或 \\0、不能是 . 或 ..',
    TARGET_EXISTS: '同一个目录里已经有这个名字,不覆盖',
    RENAME_FAILED: '系统不让改(没有权限、被占用之类),message 是系统的原话',
    NOT_A_DIR: '这是文件或别的什么,不是目录',
    DIR_UNREADABLE: '目录在,但读不出里面有什么(没有权限,macOS 的隐私保护也这样)',
    TOO_MANY_WATCHES: `订着的目录已经有 ${WORKSPACE_DIR_WATCHES_MAX} 个,先退订不用的`,
    MESSAGE_NOT_FOUND: '这个会话里没有这条用户消息,或它已删除',
    ATTACHMENT_NOT_FOUND: '这条消息没有第 index 个附件',
    ATTACHMENT_FILE_GONE: '附件记录指着的文件不在了',
    SPACE_NOT_FOUND: '空间清单里没有这个空间(或它正在删)',
    DIR_NOT_ABSOLUTE: '目录要给绝对路径;~ 与相对路径由客户端自己解析',
    DIR_NOT_FOUND: '目录不存在(addCodingDir 给的是文件也答它;listDir / watchDir 给的是文件答 NOT_A_DIR)',
    DIR_SENSITIVE: '目录(解开符号链接后)落在权限表的敏感区里:不进编程目录清单,文件树不进去列、不订',
  },
})

export type WorkspaceContract = typeof workspaceContract
