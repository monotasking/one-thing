import type { ExtensionApi } from '@onething/backend-next/extension'

export interface ComputerFrame {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface ComputerElement {
  readonly index: number
  /** AX 角色,如 AXButton;驱动判不出时是空字符串。 */
  readonly role: string
  /** 标题、AXHelp、identifier 里能拿到的文字。 */
  readonly label: string
  /** 密码框;驱动判不出角色时按 true 处理。 */
  readonly secure: boolean
  readonly depth: number
  readonly frame?: ComputerFrame
}

export interface ComputerScreenshot {
  readonly bytes: Uint8Array
  readonly mime: string
  readonly width: number
  readonly height: number
  /** 一个截图像素对应多少屏幕点。 */
  readonly pointsPerPixel: number
  readonly origin: { readonly x: number; readonly y: number }
}

/**
 * 动作之后驱动自己核对的结果:changed 生效、unchanged 界面没变(模型该换个方式,而不是重复同一步)、
 * unverifiable 看不出(Electron、网页、画布类 app 常见)。note 是驱动给的一句为什么。驱动不核对时不给。
 */
export interface ComputerEffect {
  readonly kind: 'changed' | 'unchanged' | 'unverifiable'
  readonly note: string | null
}

export interface ComputerAppState {
  /** 解析得出的元素表;驱动交不出结构时为空,只给 text。 */
  readonly elements: readonly ComputerElement[]
  /** 驱动自己渲染好的树(只交文字的驱动用);有元素表时扩展自己渲染,不用它。 */
  readonly text?: string
  readonly screenshot?: ComputerScreenshot
  /** 只有动作之后才有;见 ComputerEffect。 */
  readonly effect?: ComputerEffect
}

export interface ComputerAppInfo {
  readonly name: string
  readonly bundleId: string | null
  readonly running: boolean
}

export type ComputerTarget = { readonly element: number } | { readonly x: number; readonly y: number }

export type ComputerAction =
  | { readonly kind: 'click'; readonly target: ComputerTarget; readonly button: 'left' | 'right' | 'middle'; readonly count: number }
  | { readonly kind: 'set_value'; readonly element: number; readonly value: string }
  | { readonly kind: 'type'; readonly text: string }
  | { readonly kind: 'key'; readonly keys: string }
  | { readonly kind: 'scroll'; readonly target: ComputerTarget; readonly direction: 'up' | 'down' | 'left' | 'right'; readonly amount: number }
  | { readonly kind: 'drag'; readonly from: ComputerTarget; readonly to: ComputerTarget }
  | { readonly kind: 'secondary_action'; readonly element: number; readonly action: string }
  | { readonly kind: 'select_text'; readonly element: number; readonly start: number; readonly end: number }

export type ComputerActionKind = ComputerAction['kind']

export interface ComputerLookOptions {
  readonly screenshot: boolean
  readonly maxLongEdge: number
}

/** 驱动这一次调用的坐标:哪个会话、是否已在 onething 的卡上获准。驱动替别家回答询问时只看它。 */
export interface ComputerCallFacts {
  readonly sessionId: string
  readonly app: string
  readonly approved: boolean
  readonly signal: AbortSignal
}

/**
 * 系统里那两项权限此刻给没给。macOS 把权限记在「负责的那只 app」名下(onething 自带驱动是 onething 本身,开发时是启动它的终端),
 * 所以 grantee 说用户要在系统设置的列表里找哪一项。查不出的那一项是 null。
 */
export interface ComputerPermissions {
  readonly grantee: string
  readonly accessibility: boolean | null
  readonly screenRecording: boolean | null
  /**
   * 后台点击、按键走的是哪条路:skylight 是系统私有接口(按进程投递,最稳);public 是私有接口找不到(系统升级后可能)
   * 退回的公开接口,个别 app 收不到。驱动不报时不给。
   */
  readonly background?: 'skylight' | 'public'
}

export interface ComputerDriver {
  /** 驱动做不了动作(只能看)时为 false;扩展在出「让模型操作」的卡之前就拒。缺省当作能做。 */
  readonly canAct?: boolean
  listApps(call: ComputerCallFacts): Promise<readonly ComputerAppInfo[]>
  look(call: ComputerCallFacts, options: ComputerLookOptions): Promise<ComputerAppState>
  /** 动作后的新状态;驱动做不到时答 null,由扩展补一次 look。 */
  act(call: ComputerCallFacts, action: ComputerAction, options: ComputerLookOptions): Promise<ComputerAppState | null>
  /**
   * 只截一帧那扇窗口(不读无障碍树、不存快照),给操控画面的实时画面用(第四期,每秒约 5 次)。截的是这个会话最近看过的
   * 那扇窗口;驱动做不到时不实现,操控画面就照旧每一步一帧。截不到(窗口没了、没权限)答 null。不交给模型。
   */
  frame?(call: ComputerCallFacts, options: { readonly maxLongEdge: number }): Promise<ComputerScreenshot | null>
  /** 两项系统权限;驱动自己管权限、问不出来时不实现(设置页说「由这家驱动自己管」)。只读,不弹系统的授权框。 */
  permissions?(signal: AbortSignal): Promise<ComputerPermissions>
  /** 让系统把驱动的负责 app 加进两张授权列表并弹出系统自己的授权框;只在用户按设置页的按钮时调。驱动做不到时不实现。 */
  requestPermissions?(signal: AbortSignal): Promise<ComputerPermissions>
  close(): Promise<void>
}

export interface ComputerDriverAvailability {
  readonly available: boolean
  readonly reason: string | null
}

export interface ComputerDriverProvider {
  readonly id: string
  readonly name: string
  readonly priority: number
  detect(): Promise<ComputerDriverAvailability>
  create(api: ExtensionApi): ComputerDriver
}
