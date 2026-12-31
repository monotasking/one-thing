import { defineExtension } from '@onething/backend-next/extension'
import { EXTERNAL_API_TEXTS, ExternalApiPages } from './external-api.js'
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
    texts: [EXTERNAL_TEXT, ...EXTERNAL_API_TEXTS],
    storage: { kinds: ['truth', 'derived'] },
    description: '跑用户目录里的扩展:<store>/extensions/<id>/extension.ts,用 @onething/extension-sdk 写,每只一个进程,经协议说话。没启用的一行都不执行;启用有两条路:bash 里的 extension enable <id>,每次都弹卡(效果 extension_enable,YOLO 也弹,不能记住);设置页里打开开关,界面先让用户点头再发 external.setEnabled。它要接管所有对话的压缩(answer compact 没写 when)时两条路都再问一次,没点头那一步仍归原来的;点过的重新加载还在,停用就忘。清单写了 replaces 的要换掉一整只自带扩展,同样再问一次,没点头它一行都不接着跑(旧的那版还在就接着跑旧的);两只要换同一只,后启用的生效,先启用的停下、重新启用才回来。启用后改了文件直接换新的:复制一份到 ext/external/derived/<id>/<内容指纹>,先起新进程加载,成了才停旧的;没成就接着跑旧的那份。模型的工具调用碰了那个目录时当场换,结果写在这次调用的末尾;别处改坏的,下一轮开头提醒一次。清单里写了 provides.provider 的只在用到它的模型时才有进程:启用时试跑一次就停,选中它的模型或有请求时起,10 分钟没人用就停,后端重启不起它也在模型菜单里。别的扩展进程自己退出就重起,一分钟里第三次不再重起,改了文件再来;跑着跑着停掉的,在最近在用的那个对话里给用户留一条通知。删掉文件夹就停掉并删掉启用记录。清单里的 settings 登记成设置里同名的一节,跑着的时候有;secrets 声明要用的密钥,用户在设置里填,存进加密凭证池,填了清了就重新加载。写扩展用的接口文档:bash 里 extension api 列目录,extension api <块> 印一块,原文是这个目录里生成的 external-api-<块>.md(next:extension-api);extension api tools 印这个会话此刻给模型的工具和参数,从 request.before 看来的,这一轮结束就忘。契约 external:list、output 查询,setEnabled、reload、setSecret、clearSecret 命令。环境变量 ONETHING_NEXT_NO_EXTERNAL_EXTENSIONS=1 时一只都不跑。',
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
    const isBroken = ({ state, wantsToTakeOver }: FleetRow): boolean => state === 'kept-old' || state === 'stopped' || wantsToTakeOver.length > 0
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
    const pages = new ExternalApiPages(api.texts)
    pages.watch(api.stages)
    api.commands.register(new ExternalCommand({ fleet, api: pages, texts: api.texts, switchedOff, taken: (id) => api.extensions.has(id), told: async () => { await told() } }))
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
    api.sessions.observe(async ({ record }) => {
      if (record.type !== 'session/configured') return
      const picked = record.data.set?.model as { readonly providerId?: string } | undefined
      if (picked?.providerId !== undefined) await fleet.wakeProvider(picked.providerId)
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
