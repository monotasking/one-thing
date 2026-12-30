import { defineExtension } from '@onething/backend-next/extension'
import { EXTERNAL_TEXT, ExternalCommand, statusText } from './external-command.js'
import { ExternalFleet, type FleetRow } from './external-fleet.js'
import { ExternalNews } from './external-news.js'
import { ExternalPanel } from './external-panel.js'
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
    description: '跑用户目录里的扩展:<store>/extensions/<id>/extension.ts,用 @onething/extension-sdk 写,每只一个进程,经协议说话。没启用的一行都不执行;启用有两条路:bash 里的 extension enable <id>,每次都弹卡(效果 extension_enable,YOLO 也弹,不能记住);设置页里打开开关,界面先让用户点头再发 external.setEnabled。启用后改了文件直接换新的:复制一份到 ext/external/derived/<id>/<内容指纹>,先起新进程加载,成了才停旧的;没成就接着跑旧的那份。模型的工具调用碰了那个目录时当场换,结果写在这次调用的末尾;别处改坏的,下一轮开头提醒一次。进程自己退出就重起,一分钟里第三次不再重起,改了文件再来;跑着跑着停掉的,在最近在用的那个对话里给用户留一条通知。删掉文件夹就停掉并删掉启用记录。清单里的 settings 登记成设置里同名的一节,跑着的时候有;secrets 声明要用的密钥,用户在设置里填,存进加密凭证池,填了清了就重新加载。契约 external:list、output 查询,setEnabled、reload、setSecret、clearSecret 命令。环境变量 ONETHING_NEXT_NO_EXTERNAL_EXTENSIONS=1 时一只都不跑。',
    memory: { turn: { [BROKEN_BLOCK]: '外部扩展的状况' } },
  },
  async activate(api) {
    const news = new ExternalNews()
    const waiting: { broken: readonly FleetRow[] } = { broken: [] }
    const notices = new StopNotices(api)
    const fleet = new ExternalFleet(api, () => { void noticeBroken() }, (id, problem) => { notices.stopped(id, problem) }, () => { announce() })
    const switchedOff = (): string | null => (process.env[NO_EXTERNAL_EXTENSIONS_ENV] === '1' ? api.texts.section(EXTERNAL_TEXT, 'off', { env: NO_EXTERNAL_EXTENSIONS_ENV, dir: fleet.library.dir }) : null)
    const panel = new ExternalPanel({ api, fleet, switchedOff: () => switchedOff() !== null, told: async () => { await told() } })
    const announce = (): void => { panel.announce().catch((err: unknown) => { api.log.warn('extensions list could not be announced', { err }) }) }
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
    panel.mount()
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
    api.stages.transform('toolCall.after', async ({ args }, { sessionId }) => {
      if (!await touches(args, sessionId)) return {}
      const outcome = await within(fleet.refresh().then(told), ANSWER_WITHIN_MS)
      return { notes: outcome === null ? [api.texts.section(EXTERNAL_TEXT, 'loading')] : outcome.map((row) => statusText(api.texts, row)) }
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
