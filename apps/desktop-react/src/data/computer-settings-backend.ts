import type { Mutation, Query } from './kernel'

/** 设置页「电脑操控」那一页读的样子(扩展 computer 的状态 + 它自己那一节设置)。 */
export interface ComputerSettingsView {
  readonly enabled: boolean
  /** 设置里选的:`auto` 或某家驱动的 id。 */
  readonly driver: string
  /** 此刻真在用的那一家;还没起过为 null。 */
  readonly activeDriver: string | null
  /** 按优先级从高到低;auto 选的是第一家可用的。 */
  readonly drivers: readonly ComputerDriverView[]
  readonly allowSystemSettings: boolean
  /** 有会话在操控时自动弹出操控小窗口(第三期;缺省开)。 */
  readonly miniWindow: boolean
  /** 操控画面开着时每秒约 5 帧刷新(第四期;缺省开)。 */
  readonly liveView: boolean
  /** 把 onething 的鼠标也画到真屏幕上(第四期;缺省关)。 */
  readonly screenCursor: boolean
  /** 你自己的「不许操控」名单(第四期):显示名或 bundle id,看也不许、动也不许。 */
  readonly neverApps: readonly string[]
  /** 「以后不再问」的 app:act 为真是查看与操作都不问,否则只有查看不问。 */
  readonly granted: readonly { readonly app: string; readonly act: boolean }[]
  readonly conflicts: readonly string[]
}

export interface ComputerDriverView {
  readonly id: string
  readonly name: string
  readonly available: boolean
  readonly reason: string | null
}

/** 此刻会用的那家驱动要的两项系统权限;没有可用驱动为 null。 */
export interface ComputerPermissionsView {
  readonly driver: string
  readonly driverName: string
  /** 系统设置列表里要找的那一项;驱动自己管权限时为 null。 */
  readonly grantee: string | null
  readonly accessibility: boolean | null
  readonly screenRecording: boolean | null
  readonly problem: string | null
  /** 这家驱动能不能替你「请求授权」(让系统把它加进列表并弹出系统的授权框)。 */
  readonly canRequest: boolean
  /** 后台点击、按键走的路:skylight 系统私有接口,public 降级到的公开接口;驱动不报时为 null 或没有。 */
  readonly background?: 'skylight' | 'public' | null
}

export const COMPUTER_DRIVER_AUTO = 'auto'

/** 往「不许操控」名单里加 app 时的候选(驱动列得出的 app)。 */
export interface ComputerAppChoice {
  readonly name: string
  readonly bundleId: string | null
  readonly running: boolean
}

export interface ComputerSettingsBackend {
  status(): Query<ComputerSettingsView>
  permissions(): Query<ComputerPermissionsView | null>
  /** 驱动列得出的 app;会拉起驱动,只在页面要时问。没有可用驱动为 null。 */
  apps(): Query<readonly ComputerAppChoice[] | null>
  readonly setEnabled: Mutation<boolean, void>
  readonly setDriver: Mutation<string, void>
  readonly setAllowSystemSettings: Mutation<boolean, void>
  readonly setMiniWindow: Mutation<boolean, void>
  readonly setLiveView: Mutation<boolean, void>
  readonly setScreenCursor: Mutation<boolean, void>
  readonly revoke: Mutation<string, void>
  /** 整张「不许操控」名单写回那一节设置(加、删都是写整张)。 */
  readonly setNeverApps: Mutation<readonly string[], void>
  /** 让驱动请系统把它加进两张授权列表并弹出系统的授权框;答完重读权限。 */
  readonly requestPermissions: Mutation<void, void>
}
