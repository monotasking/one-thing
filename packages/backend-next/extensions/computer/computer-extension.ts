import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { computerContract, type ComputerPermissions, type ComputerStatus } from '@onething/contract/computer'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { BASH_TOOL_ID, defineExtension, invalidInput, type ExtensionApi, type ExtensionDefinition } from '@onething/backend-next/extension'
import { ComputerActivityFeed } from './computer-activity.js'
import { createNativeDriverProvider, realNativeProbe } from './computer-native-driver.js'
import { ComputerCommand } from './computer-command.js'
import type { ComputerDriverProvider } from './computer-driver.js'
import { ComputerDrivers } from './computer-drivers.js'
import { ElementMemory } from './computer-elements.js'
import { ComputerGrants } from './computer-grants.js'
import { ComputerLease } from './computer-lease.js'
import { ComputerLiveView } from './computer-live.js'
import { ComputerOperator } from './computer-operator.js'
import { COMPUTER_SETTINGS_VERSION, computerSettingsSchema, type ComputerSettings } from './computer-settings.js'

export const COMPUTER_SKILL_TEXT = 'computer-skill.md'
export const COMPUTER_RESULT_TEXT = 'computer-result.md'
export const COMPUTER_MANUAL_STORAGE = 'derived'
export const COMPUTER_ENVIRONMENT_BLOCK = 'computer'

/** 定时任务那一轮的卡:没人答就等这么久,然后按拒绝处理。 */
export const SCHEDULED_ASK_WAIT_MS = 120_000

/** 定时任务发进会话的那条消息的来源。 */
const SCHEDULED_SOURCE = 'ext:timer'

export function createComputerExtension(providersOf: (api: ExtensionApi) => readonly ComputerDriverProvider[]): ExtensionDefinition {
  return defineExtension({
    manifest: {
      id: 'computer',
      name: '电脑操控',
      version: '0.0.0',
      description: '电脑操控:模型在 bash 里用命令 computer 看、点、输入用户 Mac 上的原生 app(apps / open / windows / look / zoom / wait / click / set-value / type / key / scroll / drag / action / select),说明生成在 ext/computer/derived/SKILL.md(工具读它不问人),环境块 computer 只挂在工具面含 bash、且激活时(或设置改了之后)检测到至少一家可用驱动的会话上(微信、聊天、项目会话没有 bash,用不了,要用就开线程)。背后的驱动按「能力自述、别人读表」登记,按设置 computer.driver(auto 或驱动 id)选,选定的不可用就报错、不偷换;今天只有一家 onething 自带(第四期起 Cua Driver 与 Codex 电脑操控两家备用驱动删掉了;macOS 14 起,一只随桌面打包的 Swift 小程序 onething-computer,经 stdio 一行一个 JSON 说话、空闲 60 秒退出、卡住 15 秒杀掉;读无障碍树、按窗口截图;动作先走无障碍接口(AXPress、填值、选字、往焦点写字),做不了再合成键鼠事件按进程投递(SkyLight 私有接口,找不到退回公开接口),都不抬窗口、不换前台、不动真鼠标;每步动作后自己核对,答生效 / 没变化 / 无法核对,结果里多一行;系统的安全输入开着、焦点在密码框、Mac 锁屏时拒;系统权限记在 onething 名下;驱动的 canAct 为 false 时扩展在出「操作」卡之前就拒)。权限三档:computer_view(每个 app 第一次看时问)、computer_act(第一次操作时问),本会话答过不再问、卡上「以后不再问 <app>」写进 alwaysView / alwaysAct(微信这类远程渠道的会话不给这一项);computer_consequential(发送、付款、删除、提交、购买,通讯类 app 里的回车与带换行的输入、没有文字的按钮,或模型加 --consequential)每次都问、YOLO 下也问、不能记住。分级表在动作发出前拦:钥匙串与密码管理器永不操控,onething 自己(开发时是 Electron)可以操控但有授权卡在等人答时不动手(免得模型自己点允许),系统设置默认拒(allowSystemSettings 放开),浏览器只许看,终端与编辑器不许打字按键;密码框不替人输入。界面文字包成外部内容。一次只许一个会话操控(租约在那一轮结束、空闲 60 秒时还)。定时任务发来的那一轮,工具面含 bash 时卡等 2 分钟没人答就按拒绝,结果里写明哪一步没做。交给模型的截图缺省只在元素少于 5 个或带 --screenshot 时有;没交给模型的那张最新截图仍挂在这次 bash 的结果上,标 cardOnly,只画在桌面工具卡上。契约 computer:status 与 permissions(此刻会用的驱动要的辅助功能、屏幕录制两项系统权限,只读)两个查询、revoke 与 requestPermissions(让驱动请系统把负责 app 加进授权列表并弹系统自己的授权框,只在用户按设置页按钮时调)两个命令,信号 computer.status(占着的会话与 app,桌面据此画「正在操控」与停止,miniWindow 说要不要在那个会话里自动打开操控画面)。操控小窗口(第三期):每一步(看、动作之前、等你确认、动作之后、没做、出错)发信号 computer.activity,带作用点、元素框、拖拽终点、输入的字或按键(按那一帧截图上的像素);截图只用驱动本来就交的那几张,按编号留在内存里最近 6 张,用查询 computer.frame 取,不落盘、不交给模型;查询 computer.activity 答最近那一步。第四期:每一步带它那一帧的几何(原点与每像素点数);实时画面——桌面的操控画面开着时说 live on(每隔两三秒再说,5 秒不说自己停),设置 liveView 开着、有会话占着电脑、驱动有 frame(只截图不读树)时每秒约截 5 帧那扇窗口,帧另留 3 张、和每一步的帧同一条编号,每帧发信号 computer.live;设置 screenCursor(缺省关)让桌面把 onething 的鼠标也画到真屏幕上(computer.status 信号带着它)。第四期后半:子命令 open(驱动在后台打开 app、不激活,等出窗口再看,和 look 同一档授权)、windows(列窗口编号)、look --window、zoom(按最近一次截图的像素截一块原分辨率图,之后坐标按它算)、wait(等 0.1–10 秒再看);设置 neverApps 是用户自己的「不许操控」名单(显示名或 bundle id,按 app 列表对上别名,看也不许、不出卡),查询 apps 给设置页候选;--foreground(点、滚、拖、输入、按键):驱动 canForeground 为真时,每个会话每个 app 第一次问 computer_foreground(YOLO 下也问、不能记住),驱动确认用户 1 秒内没碰键鼠、切到前台用真输入做、做完还回真鼠标与原来的前台 app,途中用户动了键鼠就停;onething 自己不许 --foreground。Electron 的 app 每次读都设 AXManualAccessibility,动作后多等,窗口被整个挡住时「没变化」改成「看不出」,结果里多一句(驱动的 notice)。',
      settings: { version: COMPUTER_SETTINGS_VERSION, schema: computerSettingsSchema },
      storage: { kinds: [COMPUTER_MANUAL_STORAGE] },
      texts: [COMPUTER_SKILL_TEXT, COMPUTER_RESULT_TEXT],
      stages: { memory: { after: ['agent'] } },
      memory: { turn: { [COMPUTER_ENVIRONMENT_BLOCK]: '电脑操控' } },
    },
    async activate(api) {
      api.permissions.openStorageForReading(COMPUTER_MANUAL_STORAGE)
      const settings = (): ComputerSettings => api.settings.get<ComputerSettings>()
      const say = (key: string, values?: Readonly<Record<string, string | number>>): string => api.texts.section(COMPUTER_RESULT_TEXT, key, values)
      const announce = (): void => {
        api.signals.emit('computer.status', { holder: lease.current()?.sessionId ?? null, app: lease.current()?.app ?? null, miniWindow: settings().miniWindow, screenCursor: settings().screenCursor })
        live.poke()
      }
      const activity = new ComputerActivityFeed({ clock: api.clock, emit: (step) => { api.signals.emit('computer.activity', step) } })
      const asks = new OpenAsks()
      api.sessions.observe(({ sessionId, record }) => { asks.see(sessionId, record) })
      const drivers = new ComputerDrivers(api)
      for (const provider of providersOf(api)) drivers.register(provider)
      api.onDispose(() => drivers.drop())
      const lease = new ComputerLease(api.clock, announce)
      const grants = new ComputerGrants({ settings, patch: (patch) => api.settings.patch(patch) })
      const live = new ComputerLiveView({
        clock: api.clock,
        log: api.log,
        enabled: () => settings().enabled && settings().liveView,
        holder: () => lease.current(),
        driver: () => drivers.driverFor(settings().driver),
        publish: (sessionId, app, shot) => { api.signals.emit('computer.live', { frame: activity.keepLive(sessionId, app, shot), sessionId, app }) },
      })
      api.onDispose(() => { live.dispose() })
      const operator = new ComputerOperator({ driver: () => drivers.driverFor(settings().driver), settings, grants, lease, memory: new ElementMemory(), log: api.log, asksWaiting: () => asks.any(), say, activity, clock: api.clock })
      const manual = (): string => api.texts.section(COMPUTER_SKILL_TEXT, 'body')
      const location = await api.storage.writeText(COMPUTER_MANUAL_STORAGE, 'SKILL.md', `${api.texts.section(COMPUTER_SKILL_TEXT, 'file', { body: manual() })}\n`)
      api.commands.register(new ComputerCommand({ operator, enabled: () => settings().enabled, remote: async (sessionId) => (await api.sessions.task(sessionId)).identity.channel !== null, manual, say }))
      const usable = { now: false }
      const recheck = async (): Promise<void> => {
        const before = usable.now
        usable.now = (await drivers.rows()).some((row) => row.availability.available)
        if (before !== usable.now) api.sessions.invalidate()
      }
      await recheck()
      api.settings.onChange(() => { void drivers.drop().then(recheck).then(announce) })

      api.stages.transform('memory', ({ settings: task }) => {
        if (!task.tools.includes(BASH_TOOL_ID) || !settings().enabled || !usable.now) return {}
        return { turn: [{ key: COMPUTER_ENVIRONMENT_BLOCK, text: api.texts.section(COMPUTER_SKILL_TEXT, 'environment', { location }) }] }
      })
      api.stages.transform('turnSetup', (setup) => {
        if (setup.userMessage.source !== SCHEDULED_SOURCE || !settings().enabled || !setup.task.settings.tools.includes(BASH_TOOL_ID)) return undefined
        return { askPolicy: { wait: SCHEDULED_ASK_WAIT_MS, unanswered: 'reject' as const } }
      })
      api.stages.observe('settle', (_settle, ctx) => { operator.settled(ctx.sessionId) })

      const status = async (): Promise<ComputerStatus> => computerStatus(settings(), drivers, lease, grants)
      const routes = new Hono()
      routes.post('/api/computer/status', zValidator('json', computerContract.queries.status.input, invalidInput), async (c) => c.json({ status: await status() }))
      routes.post('/api/computer/revoke', zValidator('json', computerContract.commands.revoke.input, invalidInput), async (c) => {
        await grants.revoke(c.req.valid('json').app)
        announce()
        return c.json({ status: await status() })
      })
      routes.post('/api/computer/live', zValidator('json', computerContract.commands.live.input, invalidInput), async (c) => c.json(await live.want(c.req.valid('json').on)))
      routes.post('/api/computer/frame', zValidator('json', computerContract.queries.frame.input, invalidInput), (c) => c.json({ frame: activity.frame(c.req.valid('json').id) }))
      routes.post('/api/computer/activity', zValidator('json', computerContract.queries.activity.input, invalidInput), (c) => c.json({ activity: activity.lastActivity() }))
      routes.post('/api/computer/apps', zValidator('json', computerContract.queries.apps.input, invalidInput), async (c) => c.json({ apps: await computerApps(settings(), drivers) }))
      routes.post('/api/computer/permissions', zValidator('json', computerContract.queries.permissions.input, invalidInput), async (c) => c.json({ permissions: await computerPermissions(settings(), drivers) }))
      routes.post('/api/computer/requestPermissions', zValidator('json', computerContract.commands.requestPermissions.input, invalidInput), async (c) => c.json({ permissions: await computerPermissions(settings(), drivers, 'request') }))
      api.http.mount(routes, [computerContract])
    },
  })
}

async function computerStatus(settings: ComputerSettings, drivers: ComputerDrivers, lease: ComputerLease, grants: ComputerGrants): Promise<ComputerStatus> {
  const rows = await drivers.rows()
  const always = grants.always()
  return {
    enabled: settings.enabled,
    miniWindow: settings.miniWindow,
    liveView: settings.liveView,
    screenCursor: settings.screenCursor,
    driver: settings.driver,
    activeDriver: drivers.activeId(),
    drivers: rows.map((row) => ({ id: row.id, name: row.name, priority: row.priority, available: row.availability.available, reason: row.availability.reason })),
    holder: lease.current(),
    alwaysView: [...always.view],
    alwaysAct: [...always.act],
    conflicts: [],
  }
}

/** 设置页要的 app 候选;驱动起不来、列不出时答 null(设置页就只给一个输入框)。 */
async function computerApps(settings: ComputerSettings, drivers: ComputerDrivers): Promise<readonly { name: string; bundleId: string | null; running: boolean }[] | null> {
  try {
    const { driver } = await drivers.picked(settings.driver)
    const rows = await driver.listApps({ sessionId: '', app: '', approved: true, signal: AbortSignal.timeout(PERMISSIONS_TIMEOUT_MS) })
    return rows.map((row) => ({ name: row.name, bundleId: row.bundleId, running: row.running }))
  } catch {
    return null
  }
}

/** 问权限最多等这么久:驱动第一次起要拉起小程序、对一次协议。 */
export const PERMISSIONS_TIMEOUT_MS = 10_000

async function computerPermissions(settings: ComputerSettings, drivers: ComputerDrivers, mode: 'read' | 'request' = 'read'): Promise<ComputerPermissions | null> {
  let picked: Awaited<ReturnType<ComputerDrivers['picked']>>
  try {
    picked = await drivers.picked(settings.driver)
  } catch {
    return null
  }
  const { driver } = picked
  const base = { driver: picked.id, driverName: picked.name, canRequest: driver.requestPermissions !== undefined }
  const ask = mode === 'request' && driver.requestPermissions !== undefined ? driver.requestPermissions.bind(driver) : driver.permissions?.bind(driver)
  if (ask === undefined) return { ...base, grantee: null, accessibility: null, screenRecording: null, background: null, problem: null }
  try {
    const answer = await ask(AbortSignal.timeout(PERMISSIONS_TIMEOUT_MS))
    return { ...base, grantee: answer.grantee, accessibility: answer.accessibility, screenRecording: answer.screenRecording, background: answer.background ?? null, problem: null }
  } catch (err) {
    return { ...base, grantee: null, accessibility: null, screenRecording: null, background: null, problem: err instanceof Error ? err.message : String(err) }
  }
}

/** 哪些授权卡还在等人答:看账本里的 permission/asked 与 permission/answered;那一轮收场时连带清掉。 */
export class OpenAsks {
  private readonly open = new Set<string>()

  see(sessionId: string, record: SealedSessionRecord): void {
    if (record.type === 'permission/asked') this.open.add(`${sessionId}\u0000${record.data.requestId}`)
    else if (record.type === 'permission/answered') this.open.delete(`${sessionId}\u0000${record.data.requestId}`)
    else if (record.type === 'run/end') for (const key of [...this.open]) if (key.startsWith(`${sessionId}\u0000`)) this.open.delete(key)
  }

  any(): boolean {
    return this.open.size > 0
  }
}

export const computerExtension = createComputerExtension((api) => [createNativeDriverProvider(() => realNativeProbe(api))])
