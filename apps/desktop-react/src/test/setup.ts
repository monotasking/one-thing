/**
 * 测试环境的一处环境补丁,不是产品代码。
 *
 * 这台 node 自带一个残缺的全局 localStorage(有对象、没有 setItem),它盖掉了 jsdom
 * 提供的那一份;于是任何经过 zustand persist 的 setState 都炸在 storage.setItem。
 * 这里在**缺方法时**补一个内存实现 —— 生产代码一行不改,store 的持久化配置也不动。
 */
function memoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
  } as Storage
}

const broken =
  typeof globalThis.localStorage !== 'object' ||
  typeof globalThis.localStorage?.setItem !== 'function'

if (broken) {
  Object.defineProperty(globalThis, 'localStorage', {
    value: memoryStorage(),
    configurable: true,
    writable: true,
  })
}

/**
 * jsdom 不排版,于是也没有 `Element.prototype.scrollIntoView`(那是个布局动作)。
 * 会话卡在拿到键盘焦点时会调它一次(SessionCard 的 focused 副作用),
 * 所以任何「按方向键走卡」的用例都会炸在这里。补一个空实现:
 * 真正要验的是**焦点落在哪张卡**,滚动到视野里是浏览器的事,不是这一层的断言对象。
 */
if (typeof Element !== 'undefined' && typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = function scrollIntoView() {}
}

if (typeof Range !== 'undefined' && typeof Range.prototype.getClientRects !== 'function') {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
}

/**
 * 会话数据源的端口:测试里默认是**一个什么都不回的假端口**。
 *
 * 不装这一手的话,任何渲染了会话侧的用例都会经 `sessionsPort()` 动态 import
 * 真的连通面,进而在 jsdom 里发出 fetch / SSE ——
 * 单元测试**不该碰网**。要验取数的用例自己 `configureSessionsPort` 换一个。
 */
import { configureSessionsPort } from '../data/sessions-port'

configureSessionsPort({
  ready: async () => undefined,
  listMeta: async () => ({ success: true, sessions: [] }),
  getSegments: async () => ({ success: true, segments: [] }),
  getMessagesPage: async () => ({ success: true, messages: [] }),
  getUserMarkers: async () => ({ success: true, markers: [] }),
  // 建会话默认**不成功**:没有哪个用例该因为默认端口而凭空多出一条会话。
  // 要验建会话的用例自己 configureSessionsPort 换一个会给出 session 的。
  create: async () => ({ success: false, error: 'fake port' }),
  updateWorkingDirectory: async () => ({ success: true }),
  // 置顶默认**成功但什么都没发生**(这份假端口没有账本):与换目录同一档 ——
  // 它不该让任何用例因为默认端口而红,要验对账的用例自己换一个会改列表的。
  updatePin: async () => ({ success: true }),
  // 改名与删除同一档,理由也同一条:这份假端口没有账本,答「成了」只是为了让
  // 没在验它们的用例不因默认端口而红 —— 真要验写路的用例自己换一个会改列表的。
  rename: async () => ({ success: true }),
  delete: async () => ({ success: true }),
  onSessionEvent: () => () => undefined,
  onSessionLifecycle: () => () => undefined,
})

/**
 * 聊天数据源的端口:同一条理由,同一手 —— 默认是**一个什么都不回的假端口**。
 *
 * 不装的话,任何渲染了聊天区的用例都会经 `chatPort()` 动态 import 真的
 * 真的连通面,进而在 jsdom 里发出 fetch / SSE。要验折叠的用例
 * 自己 `configureChatPort` 换一个。
 */
import { configureChatPort } from '../data/chat-port'

configureChatPort({
  ready: async () => undefined,
  /*
   * 页那条路在这只假端口上**说不**(工单 5 ③)—— 于是这一台退回整份账本,
   * 也就是这些用例本来就在测的那条路。假端口给一份空页会把树画成空的,
   * 那是造事实;说不才是它此刻的真话。
   */
  readPage: () => Promise.reject(new Error('no page in this fake port')),
  readToolResult: () => Promise.resolve(undefined),
  listRaw: async () => ({ events: [] }),
  readBlob: async () => ({}),
  onSessionEvent: () => () => undefined,
  onSessionStream: () => () => undefined,
  sendMessage: async () => ({ success: true }),
  abort: async () => ({ success: true }),
  retryMessage: async () => ({ success: true }),
  listPendingPermissions: async () => ({ success: true, pending: [] }),
  respondPermission: async () => ({ success: true }),
})

/**
 * 斜杠命令里插件那一半的端口:同一条理由,同一手(D4 波二)。
 *
 * 默认这一份**读得到但是空**(这台机器一个插件命令都没有,那是真实存在的
 * 状态),执行口一律 `success:false` —— 没有哪个用例该因为默认端口而真的
 * 跑了一条插件命令。要验的用例自己 `configureCommandsPort` 换一个。
 *
 * 内置那七条不经端口:它们是 `@shared/slash-commands` 的编译期常量。
 */
import { configureCommandsPort } from '../data/commands-port'

configureCommandsPort({
  ready: async () => undefined,
  listPluginCommands: async () => ({ success: true, commands: [] }),
  executePluginCommand: async () => ({ success: false, error: 'no commands port in tests' }),
  compactContext: async () => ({ success: false, error: 'no commands port in tests' }),
})

/**
 * 技能读面的端口(09-12):同一条理由,同一手。默认这一份**读得到但是空** ——
 * 「这台机器上一份技能都没有」是真实存在的状态,而抽屉在命令那一档第一次开的
 * 时候就会问它;不装的话每一个开过命令抽屉的用例都会去摸真的连通面。
 * 要验技能那一组的用例自己 `configureSkillsPort` 换一个。
 */
import { configureSkillsPort } from '../data/skills-port'

configureSkillsPort({
  ready: async () => undefined,
  getAll: async () => ({ success: true, skills: [] }),
})

/**
 * agent 名册的端口:同一条理由,同一手。顶栏在每一个渲染了外壳的用例里都在,
 * 不装的话它们会一起去摸真的连通面。
 */
import { configureAgentsPort } from '../data/agents-port'

configureAgentsPort({
  ready: async () => undefined,
  list: async () => ({ success: true, agents: [] }),
  updateSessionAgent: async () => ({ success: true }),
})

/**
 * 文件面的端口:同一条理由,同一手(D5)。检索面板与文件树面板都会去摸它,
 * 不装的话它们会一起动态 import 真的连通面。
 *
 * 默认这一份**什么都不回**,而且回的是「不成功」而不是「成功但是空」——
 * 一个没接线的端口不该假装自己看见了一个空目录。要验取数的用例自己
 * `configureFilesPort` 换一个。
 */
import { configureFilesPort } from '../data/files-port'

configureFilesPort({
  ready: async () => undefined,
  listDirectory: async () => ({ success: false, error: 'no files port in tests' }),
  stat: async () => ({ success: false, error: 'no files port in tests' }),
  readContent: async () => ({ success: false, error: 'no files port in tests' }),
  saveContent: async () => ({ success: true }),
  reveal: async () => ({ success: false, error: 'no files port in tests' }),
  list: async () => ({ success: true, files: [], entries: [] }),
})

/**
 * 家目录那一格宿主事实:同一条理由,同一手(09-13)。凡画了一条路径提示的
 * 用例都会摸它,不装的话它们会一起动态 import 真的连通面。
 *
 * 默认答 `null` = **不缩** —— 那正是「还没拿到 / 这个宿主不该知道」这条路上的
 * 行为,用例因此看见的是全路径。要验 `~` 的用例自己 `configureHomeDirPort`
 * 换一个。
 */
import { configureHomeDirPort } from '../data/home-dir'

configureHomeDirPort({ get: async () => null })

/**
 * 模型名册与切模型的端口:同一条理由,同一手(D2)。composer 在每一个渲染了
 * 外壳的用例里都在,不装的话它们会一起去摸真的连通面。
 *
 * 默认这一份**成功但是空**:一个连上了、然而这台机器一个 provider 都没配的
 * core 是真实存在的状态(空表 ≠ 出错),抽屉据此画「无匹配」。要验的用例
 * 自己 `configureModelsPort` 换一个。
 *
 * **模型目录不在这条端口上**(批 7b 合并):它与设置面共用一格
 * (`providers/catalog-query.ts`),假端口在下面那份 `configureProviderSettingsPort`
 * 里 —— 同一个产地,同一份假货。
 */
/**
 * 跨会话正文检索的端口(09-02):同一条理由,同一手。检索面板一敲词就会去摸它,
 * 不装的话每个渲染了检索面的用例都会动态 import 真的连通面。
 *
 * 默认这一份**成功但是空**:一台连上了、然而一条消息都没搜到的 core 是真实存在
 * 的状态(空表 ≠ 出错),面板据此不画正文行、也不画那句「消息没搜成」。
 * 要验取数或失败态的用例自己 `configureSearchPort` 换一个。
 */
import { configureSearchPort } from '../data/search-port'
import { fakeSearchPort } from './fake-search-port'

// 全形的默认件(S4a 起端口有四条口);用例只覆盖它要的那一格。
configureSearchPort(fakeSearchPort())

import { configureModelsPort } from '../data/models-port'

configureModelsPort({
  ready: async () => undefined,
  listProviders: async () => ({ success: true, providers: [] }),
  readProviderSettings: async () => ({ success: false, error: 'no models port in tests' }),
  // 缺省**答「迁移过」**:那是今天绝大多数机器的样子,也让用例默认走
  // 「以空间那份为准、无回落」那条严格路(未迁移那条由专门的用例点名测)。
  readSettings: async () => ({
    success: true,
    settings: { storage: { spaceProviderSettingsMigratedAt: 1 } } as never,
  }),
  // 切模型默认**不成功**:没有哪个用例该因为默认端口而悄悄改了一条会话的绑定。
  updateSessionModel: async () => ({ success: false, error: 'no models port in tests' }),
})

/**
 * 模型服务设置面的端口:同一条理由,同一手。
 *
 * 默认这一份**读得到但是空**(名册空、设置空、凭证空),两条写口一律
 * `success:false` —— 没有哪个用例该因为默认端口而悄悄改了这台机器的设置或者
 * 存进一把密钥。要验取数或写回的用例自己 `configureProviderSettingsPort` 换一个。
 */
import { configureProviderSettingsPort } from '../data/provider-settings-port'

configureProviderSettingsPort({
  ready: async () => undefined,
  listProviders: async () => ({ success: true, providers: [] }),
  listDialects: async () => ({ success: true, dialects: [] }),
  probeCustom: async () => ({ ok: false, reasonKind: 'unreachable' as const, error: 'test port' }),
  listModels: async () => ({ success: true, models: [] }),
  addManualModel: async () => ({ success: false, error: 'no provider settings port in tests' }),
  removeManualModel: async () => ({ success: false, error: 'no provider settings port in tests' }),
  readSettings: async () => ({ success: false, error: 'no provider settings port in tests' }),
  saveSettings: async () => ({ success: false, error: 'no provider settings port in tests' }),
  readProviderSettings: async () => ({
    success: false,
    error: 'no provider settings port in tests',
  }),
  writeProviderSettings: async () => ({
    success: false,
    error: 'no provider settings port in tests',
  }),
  readCredentials: async () => ({ success: false, error: 'no provider settings port in tests' }),
  setCredential: async () => ({ success: false, error: 'no provider settings port in tests' }),
  setCredentialPool: async () => ({ success: false, error: 'no provider settings port in tests' }),
  clearCredential: async () => ({ success: false, error: 'no provider settings port in tests' }),
  // 登录态默认答「没登上」而不是抛:未登录是一个**真答案**,而这块面在
  // 未登录时要画的正是登录入口。抛出去会让每个用例都得先按住一个错误。
  oauthStatus: async () => ({ success: true, isLoggedIn: false }),
  oauthStart: async () => ({ success: false, error: 'no provider settings port in tests' }),
  oauthCallback: async () => ({ success: false, error: 'no provider settings port in tests' }),
  oauthLogout: async () => ({ success: false, error: 'no provider settings port in tests' }),
  oauthCancel: async () => ({ success: true, cancelled: false }),
  // 推送面默认是哑的:没有流在跑,也就没有相位要推。
  onOAuthPush: () => () => {},
  // 配额默认 `unsupported` —— 那正是绝大多数 provider 在真机上的答案。推送面同样是哑的。
  getProviderQuota: async () => ({ quota: { kind: 'unsupported' } }),
  onQuotaPush: () => () => {},
})

/**
 * 读数的端口:同一条理由,同一手。默认两口都**答不上话**(一个抛、一个
 * `success:false`),于是读数是缺席态 —— 那正是「没接线」诚实的样子,
 * 不是一张写着 0 的卡。
 */
import { configureMeterPort } from '../data/meter-port'

configureMeterPort({
  ready: async () => undefined,
  getSessionUsage: async () => {
    throw new Error('no meter port in tests')
  },
  getTokenUsage: async () => ({ success: false, error: 'no meter port in tests' }),
  // 配额:默认 unsupported,账本月桶答空 —— 卡上不出配额行。
  getQuota: async () => ({ quota: { kind: 'unsupported' } }),
  getMonthlyUsage: async () => ({
    granularity: 'month',
    buckets: [],
    totalApiCostUSD: 0,
    totalSubscriptionCostUSD: 0,
  }) as never,
  onQuotaPush: () => () => {},
})

/**
 * 工作区(space)的端口:同一条理由,同一手。Dock 在每一个渲染了外壳的用例里都在,
 * 而它开工就读一次工作区列表 —— 不装的话它们会一起去摸真的连通面。
 *
 * 默认这一份**读得到、只有默认那一个**:那是一台刚装好、还没建过空间的机器的
 * 真实样子(不是「读不到」—— 读不到会让瓦面退成兜底图标,把每个用例都拖进
 * 降级路径)。三条写口一律 `success:false`:没有哪个用例该因为默认端口而
 * 真的在这台机器上建出 / 改掉 / 删掉一个工作区。
 */
import { configureSpacesPort } from '../data/spaces-port'

configureSpacesPort({
  ready: async () => undefined,
  list: async () => ({ success: true, spaces: [{ id: 'default', name: 'Default', createdAt: 0 }] }),
  create: async () => ({ success: false, error: 'no spaces port in tests' }),
  update: async () => ({ success: false, error: 'no spaces port in tests' }),
  remove: async () => ({ success: false, error: 'no spaces port in tests' }),
})

/**
 * 凭证锁定状态与导出 / 导入的端口(第④步批 0):同一条理由,同一手。默认这一份答「就绪、钥匙在
 * 钥匙串里」—— 那是一台正常机器的样子(锁着会让每个渲染了外壳的用例都弹一条横幅);导出 / 导入
 * 一律 `success:false`:没有哪个用例该因为默认端口而真的导出或改写凭证。要验锁定的用例自己换一个。
 */
import { configureCredentialsPort } from '../data/credentials-port'

configureCredentialsPort({
  ready: async () => undefined,
  status: async () => ({ success: true, status: { tier: 'keychain', state: 'ready', encryption: 'master-key' } }),
  unlock: async () => ({ success: true, status: { tier: 'keychain', state: 'ready', encryption: 'master-key' } }),
  exportCredentials: async () => ({ success: false, error: 'no credentials port in tests' }),
  importCredentials: async () => ({ success: false, error: 'no credentials port in tests' }),
  onLockPush: () => () => undefined,
})

/**
 * 音乐面的端口:同一条理由,同一手 —— 默认是**一个什么都不回的假端口**。
 *
 * 不装的话,任何渲染了音乐面的用例都会经 `musicPort()` 动态 import 真的连通面,
 * 进而在 jsdom 里发出 fetch / SSE。默认那份读一律答 `denied`(「这台机器上没有
 * 音乐」是一个正常结局,不是一次失败 —— 与假会话端口的 `create` 默认不成功
 * 同一档纪律:没有哪个用例该因为默认端口而凭空多出一台电台)。要验音乐的用例
 * 自己 `configureMusicPort` 换一个。
 */
import { configureMusicPort } from '../data/music-port'

configureMusicPort({
  ready: async () => undefined,
  read: async () => ({ kind: 'denied', reason: 'fake port' }),
  do: async () => ({ kind: 'denied', reason: 'fake port' }),
  onResourceEvent: () => () => undefined,
})

/**
 * 宠物的端口(宠物 P2):同一手。默认读一律 `denied` —— 与「宿主没有宠物子系统」同一个结局,
 * 于是任何渲染了栖位的用例默认照 P1 行为跑。要验 `pet:` 的用例自己 `configurePetPort` 换一个。
 */
import { configurePetPort } from '../data/pet-source'

configurePetPort({
  ready: async () => undefined,
  read: async () => ({ kind: 'denied', reason: 'fake port' }),
  do: async () => ({ kind: 'denied', reason: 'fake port' }),
  onResourceEvent: () => () => undefined,
})

/**
 * 文字查询不看**播报口**(A11y 线 · A2)。
 *
 * `ui/a11y/live-region.ts` 在 body 末尾挂一块常驻的 visually-hidden 区,一条
 * toast 出场时会把它屏幕上那句话原样送进去(那正是「同源」的做法)。于是
 * `getByText('存好了')` 会同时命中屏幕上那一份和播报口里那一份,报「找到两个」。
 *
 * 判据不是「太吵了就静音」,而是**播报口不是屏幕**:它是说给听的人的那一路,
 * 屏幕断言不该看见它。所以把它加进 Testing Library 的默认忽略表(默认表本来
 * 就是 `script, style` —— 同一类「在文档里但不是界面」的东西)。
 * 要验播报本身的用例走 `liveRegionText()`,不经这一层。
 */
import { configure } from '@testing-library/react'

configure({
  defaultIgnore: 'script, style, [data-live-region], [data-live-region] *',
  asyncUtilTimeout: 2500,
})

/**
 * 设置页「内置浏览器」那一节的端口:同一条理由,同一手。
 *
 * 默认这一份**答不上话**(两口都 `success:false`)—— 那正是「没接线」诚实的
 * 样子:那一节会把错误与那一行开关并陈,开关自禁。没有哪个用例该因为默认端口
 * 而真的在这台机器上把调试口打开、或者往 MCP 名册里写进一条服务器。
 */
import { configureBrowserSettingsPort } from '../data/browser-settings-port'

configureBrowserSettingsPort({
  ready: async () => undefined,
  readSettings: async () => ({ success: false, error: 'no browser settings port in tests' }),
  saveSettings: async () => ({ success: false, error: 'no browser settings port in tests' }),
})

/**
 * **每一例之前把拼贴台那本账归零**(W4)。
 *
 * 从 W4 起「一块面在哪儿」这件事实住在拼贴树里(`workbench.regions`),
 * 形态机那边的 `placements` / `shelves[side].tabs` 只是它的投影(判词在
 * `stage/residency.ts` 文件头)。于是既有那十九个用例文件里的
 * `useStageStore.setState({ ...initialStageState })` **不再是一次完整的归零** ——
 * 它擦掉的是投影,树还在,下一次投影跑完又长回来。
 *
 * 修法不是去那十九个文件里各补一句(那正是「一件事有十九个产地」),
 * 而是把它放进这一处环境补丁:**两台 store 一起归零**,与上面那些假端口
 * 同一个身份 —— 它们都是「用例开始之前,这台机器该是什么样」。
 *
 * 用例文件自己的 `beforeEach` 排在这一条之后(vitest 的根级钩子先跑),
 * 所以谁要先摆好一份家具,照旧摆得上。
 */
import { beforeEach } from 'vitest'
import { useWorkbenchStore } from '../workbench/store'

beforeEach(() => {
  useWorkbenchStore.getState().reset()
})
