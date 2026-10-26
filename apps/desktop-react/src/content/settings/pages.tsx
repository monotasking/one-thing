import { GeneralPage } from './GeneralPage'
import { AppearancePage } from './AppearancePage'
import { DockPage } from './DockPage'
import { OpenPage } from './OpenPage'
import { BrowserSettings } from './BrowserSettings'
import { NetworkSettings } from './NetworkSettings'
import { SearchSettings } from './SearchSettings'
import { SearchStorage } from './SearchStorage'
import { NotesSettings } from './NotesSettings'
import { PermissionGrants } from './PermissionGrants'
import { PetSettings } from './PetSettings'
import { AgentsSettings } from './AgentsSettings'
import { ConnectorsSettings } from './ConnectorsSettings'
import { CredentialsSettings } from './CredentialsSettings'
import { ExtensionsPage } from './ExtensionsPage'
import { UsagePage } from './UsagePage'
import { Section } from './Section'
import { KeymapSettings } from '../KeymapSettings'
import { ModelServicesPage } from '../../providers/components/ModelServicesPanel'
import type { ReactNode } from 'react'
import { LEGACY_RPC, type BackendHas } from '../../platform/backend-capabilities'
import type { MessageKey } from '../../i18n'

/**
 * **设置页那张页表**(2026-09-13,用户拍「把模型设置移到设置中去」)。
 *
 * ── 为什么从「分区不分页」改成「左导航 + 右页」 ────────────────────────────
 * `SettingsMock.tsx` 的文件头原本写着「分区不分页:左侧竖向锚点导航等设置真长到
 * 那个量级再说」。那个量级到了 —— 模型服务是一块**要吃满高度的两栏面**
 * (左栏名册 + 右面分坑,自述 `min-width: 502`),塞进单列滚动表单只能得到
 * 嵌套滚动:外面一根条滚整页,里面一根条滚那块面,而两根条谁也说不清自己管的是
 * 哪一段。macOS 系统设置那种「左导航 + 右页」正是给这种混合版式准备的形。
 *
 * ── 表是唯一产地:导航与内容**读同一张表** ────────────────────────────────
 * 「加功能不许改骨架」在这里的字面落地:**加一页 = 这张表上加一行**。外壳
 * (`content/SettingsMock.tsx`)里没有一个页名,它只会 `SETTINGS_PAGES.map`;
 * 真机门那一屏也是照着这张表的 id 逐页点过去的。
 *
 * ── `layout` 这一格答的是「这一页的内容自己管不管滚动」 ────────────────────
 *  · `'form'` —— 单列表单,外面那层给内边距、给 `overflow: auto` (今天八页);
 *  · `'fill'` —— 内容吃满整页、自己管滚动,页这一层不加内边距也不滚
 *    (今天两页:模型服务与 Agent,两块都是 `ui/Rail` + 详情的两栏面,根是 `height: 100%`)。
 * 它是**页自述的一格数据**,不是外壳里的一句 `if (id === 'models')`。
 */
export type SettingsPageId =
  | 'general'
  | 'pet'
  | 'models'
  | 'extensions'
  | 'agents'
  | 'connectors'
  | 'appearance'
  | 'dock'
  | 'open'
  | 'search'
  | 'notes'
  | 'browser'
  | 'network'
  | 'permissions'
  | 'usage'
  | 'workspace'
  | 'keymap'

export interface SettingsPageSpec {
  id: SettingsPageId
  /** 导航行与页标题共用一个键 —— 两处说的是同一句话,不该有两份文案。 */
  titleKey: MessageKey
  /** 'form' = 单列表单(页管滚动与内边距);'fill' = 内容吃满页面、自己管滚动。 */
  layout: 'form' | 'fill'
  render: () => ReactNode
  /**
   * **这一页要后端挂着哪份契约**(S4-b 笔 12,判据在 `platform/backend-capabilities.ts`)。缺席 = 什么都不要
   * (壳本地的偏好)。连着的后端没挂这份契约时导航里不列这一页,记着的当前页落回缺省页;外壳里一个页名都不出现。
   * 实现还走旧接口的页一律自述 `LEGACY_RPC`(规矩在 `platform/backend-capabilities.ts`),新后端下不列;接上新后端那天
   * 换成它真在说的那份契约。通用、外观两页里各有一节还走旧接口(「退出后让后端继续运行」、主题),但页里大半是本机偏好,
   * 页照列 —— 节级的藏不在这张表上。
   */
  requires?: string
  /**
   * **这一页只有新后端那一套实现**(S4-c 扩展页立;判据 `platform/backend-capabilities.ts` 的 `hasContractIn`)。旧后端答
   * 「全有」,只靠 `requires` 挡不住它在旧后端下冒出来;自述这一格的页在旧后端下不列,新后端下照旧看 `requires`。
   */
  nextOnly?: true
}

/**
 * 次序判据照旧是「**用户想改的是哪件事**」,从最常改的往最少改的排:
 * 通用 → 宠物 → 模型服务 → Agent → 外观 → Dock → 打开方式 → 搜索 → 内置浏览器 → 网络代理 → 已授权 → 工作区 → 快捷键。
 *
 * 模型服务排第二而不是最后:它是这台产品里改得最勤的一页(换家、换模型、
 * 贴一把新密钥),而「已授权」与「快捷键」是**看一眼就走**的两页。
 */
export const SETTINGS_PAGES: readonly SettingsPageSpec[] = [
  { id: 'general', titleKey: 'settings.sectionGeneral', layout: 'form', render: () => <GeneralPage /> },
  /*
   * 宠物(P5,`docs/design/pet-system-2026-09.md` §12.4)。正本说「放在音乐附近,没有音乐页就放
   * 通用之后」—— 今天没有音乐页,所以它在这一行。页里自己分两节(谁陪你 / 多久开口一次),
   * 没有宠物的宿主上整页只一句话,所以节由 `PetSettings` 自己画,这里不包 `Section`。
   */
  { id: 'pet', titleKey: 'settings.pagePet', layout: 'form', render: () => <PetSettings />, requires: LEGACY_RPC },
  /*
   * 模型服务。**整块面直接摆进页里,不再包一层 `Section`** —— 它自己就有檐、
   * 有左栏、有分坑,再罩一个 11px 的节标只会多一层边界。
   * 它是今天唯一的 `fill` 页,理由写在 `layout` 那一格上。
   */
  { id: 'models', titleKey: 'item.providers', layout: 'fill', render: () => <ModelServicesPage />, requires: 'models' },
  /*
   * 扩展(S4-c)。**紧跟模型服务**:onething 的每样功能都是一只扩展,这一页列的是功能那一类(对话规则、上下文压缩、
   * 自动翻译、连接器……);服务商那一类由扩展清单自述 `provider`,归模型服务那一页管,这里不再列一遍。点一行进那只
   * 扩展的详情,设置按 `settings.get` 交回的 schema 自动画(`SettingsSchemaForm`)。只有新后端有扩展这件事,所以
   * `nextOnly`;一列行 + 详情,不需要吃满高度,是 `form`。
   */
  { id: 'extensions', titleKey: 'settings.pageExtensions', layout: 'form', render: () => <ExtensionsPage />, requires: 'extensions', nextOnly: true },
  /*
   * Agent(ACP A1-b,`docs/design/acp-integration-2026-09.md` §3.8)。**紧跟模型服务**:
   * 模型选择器里「ACP」那一组的行就是这一页的名册,两页说的是「这台产品用谁回答你」
   * 的两半 —— 一半是云上的模型,一半是本机的 agent 命令行。它是名册不是凭证
   * (登录归各家 CLI 自己),所以不塞进模型服务那一页。与它同一个形(左栏 + 详情),
   * 所以同样是 `fill`。
   */
  { id: 'agents', titleKey: 'settings.pageAgents', layout: 'fill', render: () => <AgentsSettings />, requires: LEGACY_RPC },
  /*
   * 连接器(MCP 服务器,2026-10-09)。**紧跟 Agent**:模型、agent、连接器三页说的都是
   * 「这台产品靠谁干活」—— 云上的模型、本机的 agent、外部的工具服务。一列行 + 一张表单
   * 对话框,不需要吃满高度,所以是 `form`。
   */
  { id: 'connectors', titleKey: 'settings.pageConnectors', layout: 'form', render: () => <ConnectorsSettings />, requires: 'mcp' },
  { id: 'appearance', titleKey: 'settings.pageAppearance', layout: 'form', render: () => <AppearancePage /> },
  { id: 'dock', titleKey: 'settings.sectionDock', layout: 'form', render: () => <DockPage /> },
  { id: 'open', titleKey: 'dock.openWith', layout: 'form', render: () => <OpenPage /> },
  /*
   * 下面四页各自只有一节,所以节标与页标题是同一句话 —— 但**节仍然画**:
   * 一页里将来多一节时不必回头补,而且 `<h3>` 是这几块面里辅助技术唯一的层级锚。
   *
   * 「搜索」排在「打开方式」与「内置浏览器」之间:前面五页是**每天都在改**的东西,
   * 它和内置浏览器一样是「配一次就不再看」的一页;而它排在浏览器前面,是因为搜索
   * 是这台产品每天都在用的能力,浏览器不是。
   */
  {
    id: 'search',
    titleKey: 'settings.sectionSearch',
    layout: 'form',
    requires: LEGACY_RPC,
    /*
     * 两节(2026-09-18):语义召回那一节 + **占用空间**。分两节而不是往下接几行,
     * 是因为它们回答的是两个问题(「要不要按意思找」/「这些东西占了多少地方」),
     * 而节与节之间那一档更大的间距正是这个仓表达「两件事」的说法(`Section` 的
     * 文件头:页说的是哪类事,节说的是哪件事)。
     */
    render: () => (
      <>
        <Section titleKey="settings.sectionSearch">
          <SearchSettings />
        </Section>
        <Section titleKey="search.storageTitle">
          <SearchStorage />
        </Section>
      </>
    ),
  },
  /*
   * 笔记(P4,`docs/design/notes-obsidian-cli-2026-09.md` §4.6)。**排在「搜索」
   * 之后**:笔记库是检索与附件的来源,两页说的是相邻的一件事;而它与浏览器一样
   * 是「配一次就不再看」的一页,所以仍在那五页天天要改的东西之后。
   *
   * 它自己画两节(Obsidian / 其他笔记目录),所以这里**不包 `Section`** ——
   * 一页两节时节标与页标题不是同一句话(同 `pet` 那一行)。
   */
  { id: 'notes', titleKey: 'settings.pageNotes', layout: 'form', render: () => <NotesSettings />, requires: LEGACY_RPC },
  {
    id: 'browser',
    titleKey: 'settings.sectionBrowser',
    layout: 'form',
    requires: LEGACY_RPC,
    render: () => (
      <Section titleKey="settings.sectionBrowser">
        <BrowserSettings />
      </Section>
    ),
  },
  {
    id: 'network',
    titleKey: 'settings.sectionNetwork',
    layout: 'form',
    /* 出网代理。新后端下说扩展 proxy 的契约(`data/network-settings-backend.ts` 两套实现);旧后端答「全有」,照旧列。 */
    requires: 'proxy',
    render: () => (
      <Section titleKey="settings.sectionNetwork">
        <NetworkSettings />
      </Section>
    ),
  },
  /*
   * 已授权。节由 `PermissionGrants` 自己画(S4-c):旧后端是应用级许可那一节,新后端是放过的命令、不问就用的连接器、
   * 新会话三节 —— 哪几节在由数据层那一套实现自述(`data/permission-grants-backend.ts`),这里不包 `Section`。
   */
  { id: 'permissions', titleKey: 'settings.sectionPermissions', layout: 'form', render: () => <PermissionGrants />, requires: 'settings' },
  /*
   * 用量(10-26):近几天的 token 与花费,按服务商 / 按模型分项。与「已授权」同是「看一眼就走」的一页,排在它后面。只有新后端有跨会话的
   * 用量读数(契约 `cost` 的 `usage`),所以 `nextOnly`;节由 `UsagePage` 自己画(两节:读数与分项)。
   */
  { id: 'usage', titleKey: 'settings.pageUsage', layout: 'form', render: () => <UsagePage />, requires: 'cost', nextOnly: true },
  /*
   * 工作区(第④步批 0):今天只有凭证一节 —— 导出 / 导入凭证两颗钮与一行档位说明。排在「已授权」
   * 之后、「快捷键」之前:它与「已授权」同是「看一眼就走」的一页,而凭证是跟着工作区走的东西
   * (`workspace.scopeNote`:每个工作区各有一套会话、模型服务与凭证)。
   */
  {
    id: 'workspace',
    titleKey: 'item.workspace',
    layout: 'form',
    requires: 'credentials',
    render: () => (
      <Section titleKey="item.workspace">
        <CredentialsSettings />
      </Section>
    ),
  },
  {
    id: 'keymap',
    titleKey: 'settings.sectionKeymap',
    layout: 'form',
    render: () => (
      <Section titleKey="settings.sectionKeymap">
        <KeymapSettings />
      </Section>
    ),
  },
]

/** 没选过 / 认不出时落这一页。 */
export const DEFAULT_SETTINGS_PAGE: SettingsPageId = 'general'

/** 认不认得这个页名。**存档是不可信输入**,水合那一路问的就是它。 */
export function isSettingsPageId(value: unknown): value is SettingsPageId {
  return typeof value === 'string' && SETTINGS_PAGES.some((page) => page.id === value)
}

/**
 * 这一页的声明。认不出的 id 回**缺省页**,不回 undefined —— 屏幕上永远有一页。`has` 给了就再问一句「这一页此刻画不画」
 * (S4-b 笔 12):记着的当前页在连着的后端下不画时同样落回缺省页(记忆本身不改,换回那种后端时它还在)。
 */
export function settingsPageOf(id: SettingsPageId, has: BackendHas = () => true): SettingsPageSpec {
  const page = SETTINGS_PAGES.find((one) => one.id === id)
  return page && settingsPageShown(page, has) ? page : SETTINGS_PAGES[0]!
}

/** 这一页此刻画不画:它要的那份契约挂没挂、是不是只有新后端才有(导航与 `settingsPageOf` 同一条判据)。 */
export function settingsPageShown(page: SettingsPageSpec, has: BackendHas): boolean {
  return has(page.requires, page.nextOnly)
}
