import os from 'node:os'
import path from 'node:path'
import { defineExtension } from '@onething/backend-next/extension'
import type { BackgroundCommandFact } from '@onething/contract/stages'
import { workspaceContract } from '@onething/contract/workspace'
import { WorkspaceCodingDirs } from './workspace-coding-dirs.js'
import { WorkspaceFileLists, type SensitiveCheck } from './workspace-files.js'
import { workspaceRoutes } from './workspace-routes.js'
import { listDir } from './workspace-tree.js'
import { WorkspaceDirWatches } from './workspace-tree-watch.js'

const PLATFORM_NAMES: Readonly<Record<string, string>> = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }

export const PERMISSION_MODE_LINES = {
  normal: '普通模式:读文件、写工作目录不问;读 ~/.ssh 这类敏感目录、写工作目录以外要问;跑命令要问,用户放过的那类不问。',
  yolo: 'YOLO 模式:读写文件、跑命令都不问,直接做',
} as const

export const BACKGROUND_BLOCK_LIMIT = 10

export const BACKGROUND_COMMAND_CHARS = 80

export function backgroundLine(fact: BackgroundCommandFact): string {
  const command = fact.command.replace(/\s+/g, ' ').trim()
  const shown = command.length > BACKGROUND_COMMAND_CHARS ? `${command.slice(0, BACKGROUND_COMMAND_CHARS - 1)}…` : command
  return `#${fact.number}「${shown}」${backgroundState(fact)},进程号 ${fact.pid},输出 ${fact.outputFile}`
}

function backgroundState(fact: BackgroundCommandFact): string {
  if (!fact.running) return fact.signal === null ? `已退出(exit ${fact.exitCode})` : `已退出(signal ${fact.signal})`
  const minutes = fact.runningMinutes ?? 0
  if (minutes < 1) return '在跑不到 1 分钟'
  if (minutes < 60) return `在跑 ${minutes} 分钟`
  return `在跑 ${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`
}

export function formatLocalDate(ms: number): string {
  const date = new Date(ms)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function msUntilNextLocalMidnight(ms: number): number {
  const date = new Date(ms)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime() - ms
}

export const workspaceExtension = defineExtension({
  manifest: {
    id: 'workspace',
    name: '工作区',
    version: '0.0.0',
    description: '环境块 workdir(路径、平台、shell)、permissions(这个会话现在是普通还是 YOLO 模式、各问不问;线程读的是项目的开关)、background(本会话的后台命令,一行一个:编号、命令截到 80 字、在跑多久或已退出与退出码、进程号、输出文件,最多最近 10 个,没有就不出)与 date(按天,过了本地午夜让环境重算):模型每轮知道自己在哪、能不能不问就动手、有哪些命令在后台跑、今天几号。workdir 与 permissions 只挂在有工作目录的会话上。另有契约 workspace 给界面用(U47 A-3):files 列工作目录的文件(纯 JS 照 .gitignore 跳过,嵌套的、仓库根到工作目录之间的、.git/info/exclude 都算,不调 git;.git、node_modules 这类目录、指到外面或指向目录的符号链接、权限表的敏感区(经 api.permissions.sensitiveAreas,和 AI 的读权限同一张名单;工作目录本身在敏感区里就一个都不列)跳过;最多十万个),按列表挑选挑(文件名挑得中的排前),文件表按工作目录缓存 5 秒、这个目录上任何一轮结束就作废、refresh 当场重扫(不监听文件);read / image 读工作目录里的文本(前 256KB,前 8KB 有 0 字节算二进制)与图片(按文件头认,32MB 以内),路径解开符号链接后必须还在工作目录里;attachment 按附件记录里的路径读附件给界面预览(和模型看附件同一条路径规矩,标出发送后改没改过);codingDirs / addCodingDir / removeCodingDir 是编程模式按工作目录分组时的目录清单(U58):有会话的工作目录自动在,用户手动加的(必须是存在的绝对路径、不在敏感区里)没有会话也在,移除只是不显示 —— 因为有会话才在的记成隐藏,出现新会话再显示;清单按空间存在空间自己的扩展文件 truth/coding-dirs.json 里,删空间跟着删。文件树(按绝对路径,不要会话):listDir 列一层(目录排前、按名字排,.git 与 node_modules 不列、点开头的照列,符号链接标 symlink 并说指着什么,带字节数与修改时间,敏感区的条目不列、敏感目录本身不进去,一层最多一万条)、readFile 读文本给查看器(缺省前 1MB、最多 20MB,二进制只答 binary)、readImage 读图片(32MB 以内)、stat 看一条路径的种类(跟着链接)、字节数与修改时间(给文件详情)、home 答家目录(客户端自己解析 ~ 用)、rename 同目录改名(不覆盖,源或目标在敏感区里拒,改完作废那个目录上的文件表)、watchDir / unwatchDir 订一个目录这一层的变化(经核心的 api.files.watchDir,同一个目录只监听一份、最后一个退订就停,约 100ms 一批重读这一层、和上一次对,变了发 workspace.dirChanged;每次加减订阅后把订着的全部重读一遍补上 macOS 刚建好的监听丢的事件,B31)。',
    storage: { kinds: ['truth'] },
  },
  activate(api) {
    const platform = PLATFORM_NAMES[os.platform()] ?? os.platform()
    const shell = path.basename(process.env.SHELL ?? 'sh')
    api.stages.transform('environment', (env) => ({
      promptTurn: [
        ...(env.workdir === null ? [] : [
          { key: 'workdir', text: `${env.workdir}(${platform},${shell})` },
          { key: 'permissions', text: env.yolo ? PERMISSION_MODE_LINES.yolo : PERMISSION_MODE_LINES.normal },
        ]),
        ...(env.background.length === 0 ? [] : [{ key: 'background', text: env.background.slice(-BACKGROUND_BLOCK_LIMIT).map(backgroundLine).join('\n') }]),
        { key: 'date', text: formatLocalDate(api.clock.now()) },
      ],
    }))
    const midnight = { cancel: () => {} }
    const schedule = (): void => {
      midnight.cancel = api.clock.setTimeout(() => {
        api.environment.invalidate()
        schedule()
      }, msUntilNextLocalMidnight(api.clock.now()) + 1)
    }
    schedule()
    api.onDispose(() => midnight.cancel())
    const sensitive = async (): Promise<SensitiveCheck> => { const areas = await api.permissions.sensitiveAreas(); return (realPath) => areas.covers(realPath) }
    const lists = new WorkspaceFileLists(api.files, () => api.clock.now(), sensitive)
    api.stages.observe('settle', async (_settle, ctx) => {
      const { workdir } = (await api.sessions.get(ctx.sessionId)).meta
      if (workdir !== null) lists.invalidate(workdir)
    })
    const watches = new WorkspaceDirWatches(api, async (dir) => listDir(api.files, dir, await sensitive()), (dir) => api.signals.emit('workspace.dirChanged', { path: dir }))
    api.onDispose(() => watches.dispose())
    api.http.mount(workspaceRoutes(api, { lists, codingDirs: new WorkspaceCodingDirs(api), watches, sensitive }), [workspaceContract])
  },
})
