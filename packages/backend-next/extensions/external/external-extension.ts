import { defineExtension } from '@onething/backend-next/extension'
import { EXTERNAL_TEXT, ExternalCommand, statusText } from './external-command.js'
import { ExternalFleet, type FleetRow } from './external-fleet.js'
import { ExternalNews } from './external-news.js'
import { StopNotices } from './external-stopped.js'

export const NO_EXTERNAL_EXTENSIONS_ENV = 'ONETHING_NEXT_NO_EXTERNAL_EXTENSIONS'

const BROKEN_BLOCK = 'extensions'
const BASH_TOOL = 'bash'
const ANSWER_WITHIN_MS = 1_500
const START_WITHIN_MS = 3_000

export const externalExtension = defineExtension({
  manifest: {
    id: 'external',
    name: '外部扩展',
    version: '0.0.0',
    texts: [EXTERNAL_TEXT],
    storage: { kinds: ['truth', 'derived'] },
    description: '跑用户目录里的扩展:<store>/extensions/<id>/extension.ts,用 @onething/extension-sdk 写,每只一个进程,经协议说话。没启用的一行都不执行;启用只有一条路,bash 里的 extension enable <id>,每次都弹卡(效果 extension_enable,YOLO 也弹,不能记住)。启用后改了文件直接换新的:复制一份到 ext/external/derived/<id>/<内容指纹>,先起新进程加载,成了才停旧的;没成就接着跑旧的那份。模型的工具调用碰了那个目录时当场换,结果写在这次调用的末尾;别处改坏的,下一轮开头提醒一次。进程自己退出就重起,一分钟里第三次不再重起,改了文件再来;跑着跑着停掉的,在最近在用的那个对话里给用户留一条通知。删掉文件夹就停掉并删掉启用记录。环境变量 ONETHING_NEXT_NO_EXTERNAL_EXTENSIONS=1 时一只都不跑。',
    memory: { turn: { [BROKEN_BLOCK]: '外部扩展的状况' } },
  },
  async activate(api) {
    const news = new ExternalNews()
    const waiting: { broken: readonly FleetRow[] } = { broken: [] }
    const notices = new StopNotices(api)
    const fleet = new ExternalFleet(api, () => { void noticeBroken() }, (id, problem) => { notices.stopped(id, problem) })
    const switchedOff = (): string | null => (process.env[NO_EXTERNAL_EXTENSIONS_ENV] === '1' ? api.texts.section(EXTERNAL_TEXT, 'off', { env: NO_EXTERNAL_EXTENSIONS_ENV, dir: fleet.library.dir }) : null)
    const isBroken = ({ state }: FleetRow): boolean => state === 'kept-old' || state === 'stopped'
    const noticeBroken = async (): Promise<void> => {
      const fresh = news.since(await fleet.rows()).filter(isBroken)
      const ids = new Set(fresh.map((row) => row.id))
      waiting.broken = [...waiting.broken.filter((row) => !ids.has(row.id)), ...fresh]
    }
    const told = async (): Promise<FleetRow[]> => {
      const rows = news.since(await fleet.rows())
      const ids = new Set(rows.map((row) => row.id))
      waiting.broken = waiting.broken.filter((row) => !ids.has(row.id))
      return rows
    }
    api.permissions.openForReading(fleet.library.dir)
    api.commands.register(new ExternalCommand({ fleet, texts: api.texts, switchedOff, taken: (id) => api.extensions.has(id), told: async () => { await told() } }))
    if (switchedOff() !== null) return
    api.onDispose(() => fleet.close())

    const within = async <T>(work: Promise<T>, ms: number): Promise<T | null> => {
      const late: { cancel: () => void } = { cancel: () => undefined }
      const timeout = new Promise<null>((resolve) => { late.cancel = api.clock.setTimeout(() => { resolve(null) }, ms) })
      const outcome = await Promise.race([work, timeout])
      late.cancel()
      return outcome
    }
    const touches = async (args: unknown, sessionId: string): Promise<boolean> => {
      const { dir } = fleet.library
      if ((JSON.stringify(args) ?? '').includes('extensions')) return true
      const { workdir } = (await api.sessions.task(sessionId)).settings
      return workdir !== null && (workdir === dir || workdir.startsWith(`${dir}/`))
    }
    api.stages.transform('toolCall.after', async ({ args, result }, { sessionId }) => {
      if ('ref' in result || typeof result.text !== 'string' || !await touches(args, sessionId)) return {}
      const outcome = await within(fleet.refresh().then(told), ANSWER_WITHIN_MS)
      const lines = outcome === null ? [api.texts.section(EXTERNAL_TEXT, 'loading')] : outcome.map((row) => statusText(api.texts, row))
      return lines.length === 0 ? {} : { result: { ...result, text: `${result.text}\n\n${lines.join('\n\n')}` } }
    })
    api.stages.observe('turnSetup', (_, { sessionId }) => { notices.seen(sessionId) })
    api.stages.observe('settle', (_, { sessionId }) => { notices.seen(sessionId) })
    api.stages.transform('turnSetup', ({ task }) => {
      if (waiting.broken.length === 0 || !task.settings.tools.includes(BASH_TOOL)) return {}
      const text = waiting.broken.map((row) => statusText(api.texts, row)).join('\n\n')
      waiting.broken = []
      return { promptEphemeral: [{ key: BROKEN_BLOCK, text }] }
    })
    const started = fleet.start().then(noticeBroken).catch((err: unknown) => { api.log.warn('extensions could not be started', { err }) })
    await within(started, START_WITHIN_MS)
  },
})
