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
  /** 列表里选中的那一行(AXSelected);IM 里切会话后看它就知道切到了哪一个。 */
  readonly selected?: boolean
}

export interface ComputerScreenshot {
  readonly bytes: Uint8Array
  readonly mime: string
  readonly width: number
  readonly height: number
  /** 一个截图像素对应多少屏幕点。 */
  readonly pointsPerPixel: number
  readonly origin: { readonly x: number; readonly y: number }
  /** 截这一帧时窗口上面压着别的窗口的那几块(屏幕点);桌面据此不把「真屏幕上的 onething 鼠标」画到别的 app 上。 */
  readonly covers?: readonly ComputerFrame[]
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
  /** 驱动要模型知道的一句(比如 Electron 的窗口被挡住,界面可能停在挡住之前);没有就不给。 */
  readonly notice?: string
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
  /** 看哪一扇窗口(computer windows 列出的编号);不给就是最上层那扇。 */
  readonly window?: number
}

export interface ComputerActOptions extends ComputerLookOptions {
  /**
   * 这一步在前台做(用户在卡上答应过这个会话里可以把这个 app 切到前台):驱动先确认用户没在用键鼠,把 app 切到前台,
   * 键鼠动作走真输入,做完把真鼠标与用户原来的前台 app 还回去;途中用户动了键鼠就停,答「用户接手了」。只对点、滚、拖、输入、按键有效。
   */
  readonly foreground?: boolean
}

/** 一扇窗口(computer windows 列出来的):编号给 look --window 用,框是屏幕点。 */
export interface ComputerWindowInfo {
  readonly id: number
  readonly title: string
  readonly frame: ComputerFrame
  readonly onScreen: boolean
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
  act(call: ComputerCallFacts, action: ComputerAction, options: ComputerActOptions): Promise<ComputerAppState | null>
  /** 能不能在前台做一步(见 ComputerActOptions.foreground);缺省当作不能,扩展就不出那张卡。 */
  readonly canForeground?: boolean
  /** 在后台打开一个 app(不激活、不抬窗口),等它开出窗口,答它的界面。驱动做不到时不实现,模型就用不了 computer open。 */
  open?(call: ComputerCallFacts, options: ComputerLookOptions): Promise<ComputerAppState>
  /** 列这个 app 的窗口,前面的在上层。驱动做不到时不实现。 */
  windows?(call: ComputerCallFacts): Promise<readonly ComputerWindowInfo[]>
  /**
   * 把这个 app 窗口里的一块(屏幕点)按原始分辨率截出来,长边不超过 maxLongEdge;截图的原点与每像素点数按那一块算。
   * 截的是这个会话最近看过的那扇窗口。驱动做不到时不实现。
   */
  zoom?(call: ComputerCallFacts, region: ComputerFrame, options: { readonly maxLongEdge: number }): Promise<ComputerScreenshot>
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
