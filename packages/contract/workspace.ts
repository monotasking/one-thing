import { z } from 'zod'
import { defineContract } from './contract-define.js'
import { pickMatchSchema } from './shapes.js'

export const WORKSPACE_FILES_MAX = 100_000
export const WORKSPACE_FILES_TTL_MS = 5_000
export const WORKSPACE_TEXT_MAX_BYTES = 256 * 1024
export const WORKSPACE_BINARY_SNIFF_BYTES = 8192
export const WORKSPACE_IMAGE_MAX_BYTES = 32 * 1024 * 1024
export const WORKSPACE_ALWAYS_SKIPPED: readonly string[] = ['.git', '.hg', '.svn', 'node_modules', '__pycache__', '.venv', '.DS_Store']

export const workspaceFileSchema = z.object({ path: z.string(), match: pickMatchSchema.optional() })

export type WorkspaceFile = z.infer<typeof workspaceFileSchema>

export const workspaceImageMimeSchema = z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

export const workspaceCodingDirSchema = z.object({ path: z.string(), addedAt: z.number().nullable(), sessions: z.number(), activeAt: z.number() })

export type WorkspaceCodingDir = z.infer<typeof workspaceCodingDirSchema>

const sessionPath = z.object({ sessionId: z.string().min(1), path: z.string().min(1) })

const codingDirInput = z.object({ spaceId: z.string().min(1).optional(), path: z.string().min(1) })

const codingDirsOutput = z.object({ items: z.array(workspaceCodingDirSchema) })

const CODING_DIRS_RULE = '清单 = 用户手动加的目录 + 这个空间里有会话的工作目录(没删、没归档的 coding 与 project 会话;项目里的线程、chat 会话不算),减去移除时记成隐藏的;路径一律按绝对路径归一(去掉结尾的 / 与中间的 . / ..,不解符号链接),同一个目录只出现一次。每项:path、addedAt(手动加的时刻,不是手动加的为 null)、sessions(这个目录里算数的会话个数)、activeAt(这些会话最近一次更新与 addedAt 里大的);按 activeAt 新的在前、同时的按 path。清单存在空间自己的扩展文件里,删空间跟着删,复制空间不拷'

export const workspaceContract = defineContract('workspace', '工作区:列会话工作目录里的文件(跳过 .gitignore 写的与 .git、node_modules 这类目录),按列表挑选挑(@文件);读工作目录里的文本与图片;读会话里附件记录指着的那个文件(附件预览);编程模式按工作目录分组时的目录清单(按空间分,用户能手动加一个目录、从列表移除一个目录)。工作目录按会话定(线程是项目的),chat 会话没有工作目录。', {
  commands: {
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
  },
  signals: {},
  errors: {
    SESSION_NOT_FOUND: '没有这个会话',
    NO_WORKDIR: 'chat 会话没有工作目录',
    WORKDIR_NOT_FOUND: '会话记着的工作目录不在了(被删、改名或不是目录)',
    OUTSIDE_WORKDIR: '路径解析后(符号链接也解开)不在工作目录里',
    FILE_NOT_FOUND: '工作目录里没有这个文件',
    NOT_A_FILE: '这是目录或别的什么,不是普通文件',
    NOT_TEXT: '二进制文件(前 8KB 里有 0 字节),不按文本读',
    NOT_AN_IMAGE: '不是 png / jpeg / gif / webp 图片(按文件头认)',
    TOO_LARGE: '超过上限:图片与 PDF 32MB',
    MESSAGE_NOT_FOUND: '这个会话里没有这条用户消息,或它已删除',
    ATTACHMENT_NOT_FOUND: '这条消息没有第 index 个附件',
    ATTACHMENT_FILE_GONE: '附件记录指着的文件不在了',
    SPACE_NOT_FOUND: '空间清单里没有这个空间(或它正在删)',
    DIR_NOT_ABSOLUTE: '目录要给绝对路径;~ 与相对路径由客户端自己解析',
    DIR_NOT_FOUND: '目录不存在,或那是文件不是目录',
    DIR_SENSITIVE: '目录(解开符号链接后)落在权限表的敏感区里,不进编程目录清单',
  },
})

export type WorkspaceContract = typeof workspaceContract
