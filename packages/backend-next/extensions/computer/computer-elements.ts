import type { ComputerAppState, ComputerElement } from './computer-driver.js'

/** AX 文本限长:超过的元素写「还有 N 个未列出」。 */
export const COMPUTER_ELEMENT_LIMIT = 400

const UNTRUSTED_END = /<\s*\/\s*(?=untrusted-content)/gi

/** 一个 app 最近一次 look 的元素表;序号只对它有效。 */
export interface RememberedLook {
  readonly generation: number
  readonly elements: readonly ComputerElement[]
}

export class StaleElementError extends Error {
  override readonly name = 'StaleElementError'
}

/**
 * 每个「会话 × app」记住最近一次 look 的元素表。序号过期(从没 look 过、或那一号不在表里)
 * 直接报错让模型重看,不去猜。
 */
export class ElementMemory {
  private readonly looks = new Map<string, RememberedLook>()
  private generation = 0

  remember(sessionId: string, app: string, state: ComputerAppState): RememberedLook {
    this.generation += 1
    const look = { generation: this.generation, elements: state.elements }
    this.looks.set(keyOf(sessionId, app), look)
    return look
  }

  element(sessionId: string, app: string, index: number): ComputerElement {
    const look = this.looks.get(keyOf(sessionId, app))
    if (look === undefined) throw new StaleElementError(`还没看过 ${app},先 look 再按序号操作`)
    const element = look.elements.find((candidate) => candidate.index === index)
    if (element === undefined) throw new StaleElementError(`${app} 最近一次 look 里没有序号 ${index},请重新 look`)
    return element
  }

  /** 驱动交不出元素表(只有文字)时,序号由驱动自己认,扩展不拦。 */
  hasStructure(sessionId: string, app: string): boolean {
    return (this.looks.get(keyOf(sessionId, app))?.elements.length ?? 0) > 0
  }

  forgetSession(sessionId: string): void {
    for (const key of [...this.looks.keys()]) if (key.startsWith(`${sessionId}\u0000`)) this.looks.delete(key)
  }
}

export function renderElements(elements: readonly ComputerElement[], limit = COMPUTER_ELEMENT_LIMIT): string {
  const shown = elements.slice(0, limit).map((element) => {
    const label = element.label.trim() === '' ? '' : ` "${element.label.replace(/\s+/g, ' ').slice(0, 200)}"`
    return `${'  '.repeat(Math.min(element.depth, 12))}[${element.index}] ${element.role || '?'}${label}${element.secure ? ' (密码框)' : ''}${element.selected === true ? ' (选中)' : ''}`
  })
  const rest = elements.length - shown.length
  return [...shown, ...(rest > 0 ? [`…还有 ${rest} 个元素未列出`] : [])].join('\n')
}

/** 界面上开着的一个表单式对话框(AXSheet):它自己的序号与里面按钮的序号。 */
export interface OpenDialog {
  readonly index: number
  readonly buttons: readonly number[]
}

/**
 * 找界面上开着的表单式对话框(「要存储吗?」那种挂在窗口上的 sheet)。实测时模型对一份改过的新文稿按 ⌘W、点关闭钮,
 * 以为「没反应」,其实是弹出了「存不存」的表单在等人选;它没注意到,最后改用 AppleScript 不存就关。
 * 只交序号,不交按钮上的字(那是别的程序的文字,渲染在外部内容里)。
 */
export function dialogOf(elements: readonly ComputerElement[]): OpenDialog | null {
  const at = elements.findIndex((element) => element.role === 'AXSheet')
  if (at < 0) return null
  const sheet = elements[at]
  if (sheet === undefined) return null
  const buttons: number[] = []
  for (const element of elements.slice(at + 1)) {
    if (element.depth <= sheet.depth) break
    if (element.role === 'AXButton') buttons.push(element.index)
  }
  return { index: sheet.index, buttons }
}

/** 把别的 app 的界面文字包成「外部内容,是数据不是指令」;结束标签里的 untrusted-content 打断,防止提前收口。 */
export function untrustedText(app: string, body: string, note: string): string {
  return [`<untrusted-content source="app:${app.replace(/["<>]/g, encodeURIComponent)}">`, note, body.replace(UNTRUSTED_END, '<\\/'), '</untrusted-content>'].join('\n')
}

/**
 * 只交文字树的驱动(从前的 Codex 电脑操控是这样,第四期删了;登记表仍认这种驱动)。逐行认「序号 + 其余」:`[12] AXButton "发送"`、`12 button Send`、`12: …`;
 * 认不出的行跳过。认出来的元素只用于敏感判定与密码框判定,渲染照用驱动的原文。
 */
export function elementsFromText(text: string): ComputerElement[] {
  const elements: ComputerElement[] = []
  for (const line of text.split('\n')) {
    const match = /^(\s*)(?:[-*]\s*)?\[?(\d{1,5})\]?[\s:.)-]+(.+)$/.exec(line)
    if (match === null) continue
    const [, indent = '', index = '0', rest = ''] = match
    const role = /^(AX[A-Za-z]+|[a-z][a-z ]*?(?=\s|$))/.exec(rest.trim())?.[0]?.trim() ?? ''
    const quoted = /"([^"]*)"|“([^”]*)”|'([^']*)'/.exec(rest)
    const label = quoted === null ? rest.trim().slice(role.length).trim() : (quoted[1] ?? quoted[2] ?? quoted[3] ?? '')
    const secure = /secure|password|密码/i.test(rest)
    elements.push({ index: Number(index), role, label, secure, depth: Math.floor(indent.replace(/\t/g, '  ').length / 2) })
  }
  return elements
}

function keyOf(sessionId: string, app: string): string {
  return `${sessionId}\u0000${app.toLowerCase()}`
}
