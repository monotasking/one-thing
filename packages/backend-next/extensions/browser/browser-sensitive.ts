import type { BrowserElement } from '@onething/contract/browser'

/**
 * agent 浏览器的「替用户出声」判别(设计方案第二期):照 computer 扩展的 computer-sensitive.ts 做一份浏览器版。
 * 判出声的动作出卡问人;YOLO 下不问,卡上可以选「这个会话里不再问」(12-31 用户拍定:YOLO 全放行、问得太多)。
 * 模型可以把一步升成出声,不能降。
 *
 * 另有一律拒绝(不问,直接不做):往密码框或验证码框里输字、操作支付页、点禁用的元素。
 * 选文件只经 upload(12-31 用户拍定放开、不问):click / type 落在文件框上照旧拒,提示改用 upload。
 */

/** 元素文字里出现就判出声的词:发帖、评论、私信、点赞、关注、提交、购买、删除一族(含英文)。 */
const SPEAKING_WORDS = [
  '发送', '发出', '发布', '发表', '发帖', '发微博', '发动态', '评论', '回复', '留言', '私信', '点赞', '赞同', '喜欢', '收藏',
  '关注', '取关', '取消关注', '转发', '转推', '分享', '投票', '举报', '拉黑', '屏蔽', '加好友', '添加好友', '订阅', '报名',
  '提交', '确认', '同意', '购买', '下单', '支付', '付款', '转账', '删除', '移除', '清空', '注销', '退出登录',
  'send', 'post', 'publish', 'tweet', 'retweet', 'repost', 'reply', 'comment', 'like', 'unlike', 'upvote', 'downvote',
  'follow', 'unfollow', 'subscribe', 'share', 'vote', 'report', 'block', 'connect', 'join', 'submit', 'confirm', 'agree', 'accept',
  'buy', 'purchase', 'order', 'checkout', 'pay', 'donate', 'delete', 'remove', 'sign out', 'log out',
]

/** 单字「赞」只在整个名字就是它(或它加数字)时算,免得「赞助商」这类误判。 */
const BARE_LIKE = /^赞\s*\d*$/

const ENTER = /(^|\+)(enter|return|numpadenter)$/i

export type BrowserActKind = 'click' | 'type' | 'select' | 'key' | 'upload'

export interface BrowserActFacts {
  readonly kind: BrowserActKind
  /** inspect 答的元素;key 没给编号又没有焦点时为 null。 */
  readonly element: BrowserElement | null
  /** type 要输的字。 */
  readonly text?: string
  /** type 输完按回车。 */
  readonly submit?: boolean
  /** key 的组合。 */
  readonly keys?: string
  /** upload 要传的文件(绝对路径)。 */
  readonly files?: readonly string[]
  /** 模型自己要求按出声处理。只能升,不能降。 */
  readonly modelAsked: boolean
}

export type BrowserActVerdict =
  | { readonly kind: 'refused'; readonly why: BrowserRefusal }
  | { readonly kind: 'speaks'; readonly why: string }
  | { readonly kind: 'quiet' }

export type BrowserRefusal = 'secret' | 'payment' | 'file' | 'disabled' | 'not-editable' | 'not-select'

export function judgeBrowserAct(facts: BrowserActFacts): BrowserActVerdict {
  const { kind, element } = facts
  if (element?.paymentPage === true) return { kind: 'refused', why: 'payment' }
  if (kind === 'upload') return element?.disabled === true ? { kind: 'refused', why: 'disabled' } : { kind: 'quiet' }
  if (element !== null && element.inputType === 'file') return { kind: 'refused', why: 'file' }
  if (kind === 'type') {
    if (element === null || !element.editable) return { kind: 'refused', why: 'not-editable' }
    if (element.secret) return { kind: 'refused', why: 'secret' }
  }
  if (kind === 'key' && element?.secret === true) return { kind: 'refused', why: 'secret' }
  if (kind === 'select' && (element === null || element.tag !== 'select')) return { kind: 'refused', why: 'not-select' }
  if (element?.disabled === true && kind !== 'key') return { kind: 'refused', why: 'disabled' }

  const speaks = speakingReason(facts)
  if (speaks !== null) return { kind: 'speaks', why: speaks }
  if (facts.modelAsked) return { kind: 'speaks', why: '模型要求按替你出声处理' }
  return { kind: 'quiet' }
}

function speakingReason({ kind, element, text, submit, keys }: BrowserActFacts): string | null {
  if (kind === 'click' && element !== null) {
    const word = wordHit(element.name)
    if (word !== null) return `按钮文字是「${clip(element.name)}」`
    if (element.submits) return '这是提交表单的按钮'
    if (element.pressed !== null && element.name.trim() === '') return '没有文字的开关按钮,可能是点赞或关注'
    return null
  }
  if (kind === 'type') {
    if (submit === true) return '输完会按回车,可能直接发出去'
    if (text !== undefined && /[\r\n]/.test(text)) return '输入里带换行,有的网站按回车就会发出去'
    return null
  }
  if (kind === 'key') {
    const combo = (keys ?? '').replace(/\s+/g, '')
    if (ENTER.test(combo)) return `按 ${keys ?? ''},可能提交表单或直接发出去`
    if (/^(space|\s)$/i.test(combo) && element !== null && !element.editable) {
      const word = wordHit(element.name)
      if (word !== null || element.submits) return `在「${clip(element.name)}」上按空格等于点它`
    }
    return null
  }
  return null
}

function wordHit(name: string): string | null {
  const lower = name.toLowerCase().trim()
  if (BARE_LIKE.test(lower)) return '赞'
  return SPEAKING_WORDS.find((word) => (/^[a-z ]+$/.test(word) ? new RegExp(`\\b${word}\\b`).test(lower) : lower.includes(word))) ?? null
}

function clip(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > 40 ? `${flat.slice(0, 39)}…` : flat
}

/** 卡片标题里给人看的那一步:点了什么、输了什么(截短)、按了什么键。 */
export function describeAct(facts: Pick<BrowserActFacts, 'kind' | 'element' | 'text' | 'keys' | 'submit' | 'files'>): string {
  const name = facts.element === null ? '' : clip(facts.element.name) || facts.element.role
  const ref = facts.element === null ? '' : `[${facts.element.ref}]`
  switch (facts.kind) {
    case 'click':
      return `点 ${ref}「${name}」`
    case 'type':
      return `在 ${ref}「${name}」里输入「${clip(facts.text ?? '')}」${facts.submit === true ? '并按回车' : ''}`
    case 'select':
      return `在 ${ref}「${name}」里选「${clip(facts.text ?? '')}」`
    case 'key':
      return `按 ${facts.keys ?? ''}${ref === '' ? '' : `(焦点在 ${ref}「${name}」)`}`
    case 'upload':
      return `在 ${ref}「${name}」上传 ${facts.files?.map(fileName).join('、') ?? ''}`
  }
}

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}
