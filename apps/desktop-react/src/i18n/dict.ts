import { zh } from './zh'
import { en } from './en'

/**
 * 字典与翻译的纯函数部分(不读任何 store)。`./index.ts` 在它上面加「当前语言」(读 stage store);
 * 不跑整套壳的页面(电脑操控的小窗口 `src/computer-mini/`)直接用这里,免得为了一句文案把布局 store 也带进来。
 */
export type MessageKey = keyof typeof zh

/** 用户能选的三档;'system' 不是一种语言,是「问浏览器」。 */
export type Locale = 'system' | 'zh' | 'en'

/** 解析之后的真实语言 —— 字典只认这两个。 */
export type Lang = 'zh' | 'en'

export type MessageVars = Record<string, string | number>
export type TFn = (key: MessageKey, vars?: MessageVars) => string

const DICTS: Record<Lang, Record<MessageKey, string>> = { zh, en }

export const LOCALES: Locale[] = ['system', 'zh', 'en']

/** 'system' 只在这里被翻译成一门真语言,别处不许再判一次 navigator。 */
export function resolveLang(locale: Locale): Lang {
  if (locale !== 'system') return locale
  const nav = typeof navigator === 'undefined' ? '' : navigator.language
  return nav.toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

/** {name} 形插值。没给的占位原样留着 —— 不静默吞,方便一眼看出漏传。 */
export function format(template: string, vars?: MessageVars): string {
  if (!vars) return template
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in vars ? String(vars[name]) : whole,
  )
}

export function translate(lang: Lang, key: MessageKey, vars?: MessageVars): string {
  return format(DICTS[lang][key], vars)
}

/**
 * 一段来自后端的字符串是不是字典里的键。后端名册有时交的是键(内置服务商的
 * `description`),有时交的是人话(插件 / 旧后端)—— 先问它是不是键,再决定
 * 翻译还是原样显示,而不是拿 `as MessageKey` 去骗类型检查。
 */
export function isMessageKey(key: string): key is MessageKey {
  return Object.prototype.hasOwnProperty.call(zh, key)
}

/**
 * 单复数:英文里「1 session / 3 sessions」是两句话,中文里是同一句。
 * 计数文案屈指可数(今天两处:QuickLook 的消息数、SearchPanel 的检索总数),
 * 不值得引进 Intl.PluralRules —— 两个键,按数选一个。
 * 真要长到五处、十处再谈把它换成规则表。
 *
 * **凡是英文里带可数名词的计数文案都该走这里**:08-31 走查在屏幕上量到过
 * 「1 results · all shown」—— 少的不是规则表,是有人忘了用这个函数。
 */
export function plural(count: number, one: MessageKey, many: MessageKey): MessageKey {
  return count === 1 ? one : many
}

