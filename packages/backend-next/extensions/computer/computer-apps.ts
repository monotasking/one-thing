/**
 * app 分级表:按 bundle id(或显示名)匹配,纯数据。分级在动作发出之前就拦,
 * 「永不操控」与「默认拒绝」的 app 在扩展内部直接拒,不出卡,YOLO 也绕不过。
 *
 * onething 自己(开发时跑的是 Electron,所以 Electron 也算)可以操控,方便它测自己的界面;
 * 但有授权卡在等人答的时候不许对它动手,免得模型自己点「允许」,见 ComputerOperator。
 */
export type ComputerAppClass = 'self' | 'secrets' | 'system-settings' | 'terminal' | 'browser' | 'finder' | 'other'

export type ComputerAppTag = 'messaging' | 'payment'

export interface ComputerAppRule {
  readonly class: ComputerAppClass
  readonly tags: readonly ComputerAppTag[]
  /** 批准卡上加的一行警示;没有就是 null。 */
  readonly warning: string | null
}

interface AppRow extends ComputerAppRule {
  readonly bundleIds: readonly string[]
  readonly names: readonly string[]
}

const ROWS: readonly AppRow[] = [
  { class: 'self', tags: [], warning: '可能是 onething 自己;有授权卡在等你答时不会动手', bundleIds: ['com.onething.app', 'com.onething.desktop', 'com.github.electron'], names: ['onething', 'electron'] },
  { class: 'secrets', tags: [], warning: null, bundleIds: ['com.apple.keychainaccess', 'com.apple.passwords', 'com.1password.1password', 'com.agilebits.onepassword7', 'com.bitwarden.desktop', 'com.lastpass.lastpassmacdesktop'], names: ['keychain access', '钥匙串访问', 'passwords', '密码', '1password', '1password 7', 'bitwarden', 'lastpass'] },
  { class: 'system-settings', tags: [], warning: '能改系统设置', bundleIds: ['com.apple.systempreferences', 'com.apple.settings'], names: ['system settings', 'system preferences', '系统设置', '系统偏好设置'] },
  { class: 'terminal', tags: [], warning: '能跑命令;命令请用 bash 工具', bundleIds: ['com.apple.terminal', 'com.googlecode.iterm2', 'dev.warp.warp-stable', 'com.microsoft.vscode', 'com.todesktop.230313mzl4w4u92', 'com.mitchellh.ghostty', 'net.kovidgoyal.kitty', 'io.alacritty'], names: ['terminal', '终端', 'iterm', 'iterm2', 'warp', 'visual studio code', 'code', 'cursor', 'ghostty', 'kitty', 'alacritty'] },
  { class: 'browser', tags: [], warning: '网页操作请用内置浏览器或 web_fetch', bundleIds: ['com.apple.safari', 'com.google.chrome', 'company.thebrowser.browser', 'org.mozilla.firefox', 'com.microsoft.edgemac', 'com.brave.browser'], names: ['safari', 'google chrome', 'chrome', 'arc', 'firefox', 'microsoft edge', 'brave browser'] },
  { class: 'finder', tags: [], warning: '能打开、改动、删除任何文件', bundleIds: ['com.apple.finder'], names: ['finder', '访达'] },
  { class: 'other', tags: ['messaging'], warning: '能替你发消息', bundleIds: ['com.tencent.xinwechat', 'com.apple.mobilesms', 'com.apple.mail', 'com.tinyspeck.slackmacgap', 'ru.keepcoder.telegram', 'com.hnc.discord', 'com.microsoft.teams2', 'com.alibaba.dingtalkmac', 'com.bytedance.lark', 'com.electron.lark', 'com.tencent.qq', 'net.whatsapp.whatsapp', 'com.readdle.smartemail-mac', 'com.microsoft.outlook'], names: ['wechat', '微信', 'messages', '信息', 'mail', '邮件', 'slack', 'telegram', 'discord', 'microsoft teams', 'dingtalk', '钉钉', 'lark', 'feishu', '飞书', 'qq', 'whatsapp', 'spark', 'microsoft outlook', 'outlook'] },
  { class: 'other', tags: ['payment'], warning: '可能涉及付款', bundleIds: ['com.alipay.mac', 'com.apple.appstore', 'com.apple.wallet'], names: ['alipay', '支付宝', 'app store', 'wallet', '钱包'] },
]

const OTHER: ComputerAppRule = { class: 'other', tags: [], warning: null }

export function appRuleOf(app: string, bundleId: string | null = null): ComputerAppRule {
  const id = (bundleId ?? (app.includes('.') && !app.includes(' ') ? app : '')).toLowerCase()
  const name = app.trim().toLowerCase()
  const row = ROWS.find((candidate) => (id !== '' && candidate.bundleIds.includes(id)) || candidate.names.includes(name) || candidate.bundleIds.includes(name))
  return row === undefined ? OTHER : { class: row.class, tags: row.tags, warning: row.warning }
}

export type ComputerAppVerdict =
  | { readonly kind: 'refused'; readonly reason: string }
  | { readonly kind: 'view-only'; readonly reason: string }
  | { readonly kind: 'no-typing'; readonly reason: string }
  | { readonly kind: 'usable' }

/** 这个 app 允许到哪一步。allowSystemSettings 是用户在设置里放开的。 */
export function appVerdictOf(rule: ComputerAppRule, allowSystemSettings: boolean): ComputerAppVerdict {
  switch (rule.class) {
    case 'secrets': return { kind: 'refused', reason: '不操控钥匙串与密码管理器' }
    case 'system-settings': return allowSystemSettings ? { kind: 'usable' } : { kind: 'refused', reason: '系统设置默认不许操控,要在设置里放开' }
    case 'browser': return { kind: 'view-only', reason: '浏览器只许看;网页操作请用内置浏览器或 web_fetch' }
    case 'terminal': return { kind: 'no-typing', reason: '终端与编辑器只许看和点,不许打字与按键;命令请用 bash 工具' }
    case 'self':
    case 'finder':
    case 'other': return { kind: 'usable' }
  }
}
