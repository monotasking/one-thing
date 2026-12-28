import type { ComputerAppRule } from './computer-apps.js'
import type { ComputerAction, ComputerElement } from './computer-driver.js'

/** 按元素文字判敏感用的词:发送、付款、删除、购买、提交(以及英文)。 */
const CONSEQUENTIAL_WORDS = [
  '发送', '发出', '付款', '支付', '付钱', '转账', '删除', '移除', '清空', '购买', '下单', '提交', '确认支付', '确认付款',
  // 「要不要存储」对话框里丢掉改动的那一颗:点了就回不来。
  '不存储', '不保存', '放弃更改', "don't save", 'discard',
  'send', 'pay', 'payment', 'purchase', 'buy', 'order', 'checkout', 'delete', 'remove', 'erase', 'trash', 'submit', 'transfer',
]

/**
 * 没有文字也不会是「发送」的角色:列表里的一行、格子、纯文字、输入框、列表本身。IM 里切会话点的就是这些,
 * 以前它们没有文字也按「可能是发送」每次问,YOLO 下也问。
 */
const NEVER_SENDS_ROLES = new Set(['AXRow', 'AXCell', 'AXStaticText', 'AXTextField', 'AXTextArea', 'AXSearchField', 'AXList', 'AXTable', 'AXOutline', 'AXScrollArea'])

const SUBMIT_KEYS = /(^|\+)(return|enter|kp_enter)$/i

export interface SensitiveFacts {
  readonly action: ComputerAction
  readonly rule: ComputerAppRule
  /** 动作作用的元素(按序号指的);坐标动作没有。 */
  readonly element: ComputerElement | null
  /** 模型自己要求按敏感处理。只能升,不能降。 */
  readonly modelAsked: boolean
}

export interface SensitiveVerdict {
  readonly sensitive: boolean
  readonly why: string | null
}

/**
 * 三层判定,只升不降:
 * 1. 通讯 / 支付类 app 里,回车、cmd+enter、带换行的输入直接会发出去;
 * 2. 被点元素的文字命中发送、付款、删除、购买、提交;通讯类 app 里没有文字的可点元素也算;
 * 3. 模型可以把一个动作升成敏感,但不能把前两层判出的敏感降回去。
 */
export function judgeSensitive({ action, rule, element, modelAsked }: SensitiveFacts): SensitiveVerdict {
  const sending = rule.tags.includes('messaging') || rule.tags.includes('payment')
  if (sending && action.kind === 'key' && SUBMIT_KEYS.test(action.keys.replace(/\s+/g, ''))) return { sensitive: true, why: `在会直接发出的 app 里按 ${action.keys}` }
  if (sending && (action.kind === 'type' || action.kind === 'set_value')) {
    const text = action.kind === 'type' ? action.text : action.value
    if (/[\r\n]/.test(text)) return { sensitive: true, why: '输入里带换行,会直接发出' }
  }
  if (action.kind === 'click' || action.kind === 'secondary_action') {
    if (element !== null) {
      const words = wordHit(`${element.label} ${action.kind === 'secondary_action' ? action.action : ''}`)
      if (words !== null) return { sensitive: true, why: `按钮文字是「${clip(element.label)}」` }
      if (sending && element.label.trim() === '' && !NEVER_SENDS_ROLES.has(element.role)) return { sensitive: true, why: '通讯类 app 里没有文字的按钮,可能是发送' }
    } else if (sending) {
      return { sensitive: true, why: '在通讯类 app 里按坐标点,看不出点的是什么' }
    }
  }
  if (modelAsked) return { sensitive: true, why: '模型要求按敏感处理' }
  return { sensitive: false, why: null }
}

function wordHit(text: string): string | null {
  const lower = text.toLowerCase()
  return CONSEQUENTIAL_WORDS.find((word) => (/^[a-z]+$/.test(word) ? new RegExp(`\\b${word}\\b`).test(lower) : lower.includes(word))) ?? null
}

function clip(text: string): string {
  return text.length > 40 ? `${text.slice(0, 39)}…` : text
}
