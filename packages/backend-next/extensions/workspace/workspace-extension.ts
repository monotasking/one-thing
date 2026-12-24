import { ownWorkdir } from '@onething/contract/session-fold'
import os from 'node:os'
import path from 'node:path'
import { defineExtension, type BackendFacts } from '@onething/backend-next/extension'
import type { CallFact, OpenName } from '@onething/contract/stages'
import { workspaceContract } from '@onething/contract/workspace'
import { WorkspaceCodingDirs } from './workspace-coding-dirs.js'
import { WorkspaceFileLists, type SensitiveCheck } from './workspace-files.js'
import { workspaceRoutes } from './workspace-routes.js'
import { listDir } from './workspace-tree.js'
import { WorkspaceDirWatches } from './workspace-tree-watch.js'

const PLATFORM_NAMES: Readonly<Record<string, string>> = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }

const LAUNCHER_NAMES: Readonly<Record<string, string>> = { desktop: 'the onething desktop app', cli: 'the onething-next CLI' }

export function hostLine(backend: BackendFacts): string {
  const launcher = backend.launchedBy === null ? 'a direct command' : LAUNCHER_NAMES[backend.launchedBy] ?? backend.launchedBy
  return `this session runs inside the onething backend, pid ${backend.pid}, store ${backend.storeRoot}, started by ${launcher}`
}

export const BACKGROUND_BLOCK_LIMIT = 10

export const BACKGROUND_LABEL_CHARS = 80

export function backgroundLine(fact: CallFact): string {
  const label = fact.label.replace(/\s+/g, ' ').trim()
  const shown = label.length > BACKGROUND_LABEL_CHARS ? `${label.slice(0, BACKGROUND_LABEL_CHARS - 1)}…` : label
  return `#${fact.number} ${fact.toolId} "${shown}" ${backgroundState(fact)}`
}

function backgroundState(fact: CallFact): string {
  if (fact.state === 'ended') return fact.ending === null ? 'ended' : `ended (${fact.ending})`
  if (fact.state === 'queued') return 'queued'
  const minutes = fact.runningMinutes ?? 0
  if (minutes < 1) return 'running < 1 min'
  if (minutes < 60) return `running ${minutes} min`
  return `running ${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

export function nameLine(entry: OpenName): string {
  const access = entry.read && entry.write ? 'read, write' : entry.write ? 'write' : 'read'
  return `#${entry.name} ${entry.label} (${access})${entry.state === null ? '' : ` ${entry.state}`}`
}

export function usableNames(names: readonly OpenName[], tools: readonly string[]): readonly OpenName[] {
  return names.filter((entry) => (entry.read && tools.includes('read')) || (entry.write && tools.includes('write')))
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
    description: '环境块 cwd(路径、平台、shell)、host(这个会话跑在哪个后端进程里:pid、store、由谁拉起;只给工具面上有 bash 的会话)、background(本会话转到后台的调用,一行一个:号、哪只工具、说明截到 80 字、在跑多久 / 在排队 / 已结束与收场话,最多最近 10 个,没有就不出)、names(打开表里有名字的东西,一行一个:#名字、是什么、能读还是能写、状态 —— 线程看得到 #项目,项目看得到它的 #T<n> 与它们是否已退出,连着的渠道如 #微信 渠道会话与别的顶层会话都看得到;没有 read、write 可用的名字不列;没有就不出)与 date(按天,过了本地午夜让会话的内存重算):模型每轮知道自己在哪、跑在哪个进程里、有哪些调用在后台跑、今天几号;块里的文字是英文。cwd 只挂在有工作目录的会话上。权限状态与规则不进环境块:问不问由系统判,模型只在调用被拒时从工具结果里看到(U61)。另有契约 workspace 给界面用(U47 A-3):files 列工作目录的文件(纯 JS 照 .gitignore 跳过,嵌套的、仓库根到工作目录之间的、.git/info/exclude 都算,不调 git;.git、node_modules 这类目录、指到外面或指向目录的符号链接、权限表的敏感区(经 api.permissions.sensitiveAreas,和 AI 的读权限同一张名单;工作目录本身在敏感区里就一个都不列)跳过;最多十万个),按列表挑选挑(文件名挑得中的排前),文件表按工作目录缓存 5 秒、这个目录上任何一轮结束就作废、refresh 当场重扫(不监听文件);read / image 读工作目录里的文本(前 256KB,前 8KB 有 0 字节算二进制)与图片(按文件头认,32MB 以内),路径解开符号链接后必须还在工作目录里;attachment 按附件记录里的路径读附件给界面预览(和模型看附件同一条路径规矩,标出发送后改没改过);codingDirs / addCodingDir / removeCodingDir 是编程模式按工作目录分组时的目录清单(U58):有会话的工作目录自动在,用户手动加的(必须是存在的绝对路径、不在敏感区里)没有会话也在,移除只是不显示 —— 因为有会话才在的记成隐藏,出现新会话再显示;清单按空间存在空间自己的扩展文件 truth/coding-dirs.json 里,删空间跟着删。文件树(按绝对路径,不要会话):listDir 列一层(目录排前、按名字排,.git 与 node_modules 不列、点开头的照列,符号链接标 symlink 并说指着什么,带字节数与修改时间,敏感区的条目不列、敏感目录本身不进去,一层最多一万条)、readFile 读文本给查看器(缺省前 1MB、最多 20MB,二进制只答 binary)、readImage 读图片(32MB 以内)、stat 看一条路径的种类(跟着链接)、字节数与修改时间(给文件详情)、home 答家目录(客户端自己解析 ~ 用)、rename 同目录改名(不覆盖,源或目标在敏感区里拒,改完作废那个目录上的文件表)、media(按绝对路径把音频 / 视频流出来给播放条,128MB 以内,带 content-type 与长度)、watchDir / unwatchDir 订一个目录这一层的变化(经核心的 api.files.watchDir,同一个目录只监听一份、最后一个退订就停,约 100ms 一批重读这一层、和上一次对,变了发 workspace.dirChanged;每次加减订阅后把订着的全部重读一遍补上 macOS 刚建好的监听丢的事件,B31)。',
    storage: { kinds: ['truth'] },
    memory: { turn: { cwd: '当前目录', host: '后端进程', names: '能写的名字', background: '后台调用', date: '日期' } },
  },
  activate(api) {
    const platform = PLATFORM_NAMES[os.platform()] ?? os.platform()
    const shell = path.basename(process.env.SHELL ?? 'sh')
    api.stages.transform('memory', ({ settings, open }) => {
      const names = usableNames(open.names, settings.tools)
      return { turn: [
        ...(settings.workdir === null ? [] : [{ key: 'cwd', text: `${settings.workdir} (${platform}, ${shell})` }]),
        ...(settings.tools.includes('bash') ? [{ key: 'host', text: hostLine(api.backend) }] : []),
        ...(names.length === 0 ? [] : [{ key: 'names', text: names.map(nameLine).join('\n') }]),
        ...(open.calls.length === 0 ? [] : [{ key: 'background', text: open.calls.slice(-BACKGROUND_BLOCK_LIMIT).map(backgroundLine).join('\n') }]),
        { key: 'date', text: formatLocalDate(api.clock.now()) },
      ] }
    })
    const midnight = { cancel: () => {} }
    const schedule = (): void => {
      midnight.cancel = api.clock.setTimeout(() => {
        api.sessions.invalidate()
        schedule()
      }, msUntilNextLocalMidnight(api.clock.now()) + 1)
    }
    schedule()
    api.onDispose(() => midnight.cancel())
    const sensitive = async (): Promise<SensitiveCheck> => { const areas = await api.permissions.sensitiveAreas(); return (realPath) => areas.covers(realPath) }
    const lists = new WorkspaceFileLists(api.files, () => api.clock.now(), sensitive)
    api.stages.observe('settle', async (_settle, ctx) => {
      const workdir = ownWorkdir((await api.sessions.get(ctx.sessionId)).meta)
      if (workdir !== null) lists.invalidate(workdir)
    })
    const watches = new WorkspaceDirWatches(api, async (dir) => listDir(api.files, dir, await sensitive()), (dir) => api.signals.emit('workspace.dirChanged', { path: dir }))
    api.onDispose(() => watches.dispose())
    api.http.mount(workspaceRoutes(api, { lists, codingDirs: new WorkspaceCodingDirs(api), watches, sensitive }), [workspaceContract])
  },
})
