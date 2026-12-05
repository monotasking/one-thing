import type { ImageRef } from '../../model/blocks'

/**
 * `ImageRef` 的**文字口径** —— 一处一份,免得每个读者各拼一遍。
 *
 * 两员(`url` 与 Obsidian `embed`)在三个地方要被说成字:复制 / 查看源码要的是
 * **作者写下的那一行**,芯片与檐要的是**一个说得出口的名字**,诚实态要的是**那条
 * 地址**。三件事各不相同,所以是三个函数,不是一个 `toString`。
 */

/** `|300` / `|300x200` 是 Obsidian 的尺寸,不是别名 —— 显示时不念它。 */
const SIZED = /^\d+(?:x\d+)?$/i

/** 显示用的 alt:嵌入的纯数字尾段是宽度,屏幕上一个字都不该说。 */
export function imageRefAlt(ref: ImageRef, alt: string): string {
  if (ref.kind !== 'embed') return alt
  return SIZED.test(alt.trim()) ? '' : alt
}

/** 作者写下的那一行(查看源码 / 复制重组)。嵌入原样还成 `![[x|tail]]`。 */
export function imageRefMarkdown(ref: ImageRef, alt: string, title?: string): string {
  if (ref.kind === 'embed') return `![[${ref.target}${alt ? `|${alt}` : ''}]]`
  return title === undefined ? `![${alt}](${ref.url})` : `![${alt}](${ref.url} "${title}")`
}

/**
 * 诚实态与悬停提示里那条「地址」。嵌入给的是**名字**(作者写的那一条),
 * 因为库里那个文件的绝对路径此刻还不知道 —— 解开之后由调用方自己给路径。
 */
export function imageRefAddress(ref: ImageRef): string {
  return ref.kind === 'embed' ? ref.target : ref.url
}

/** 一枚图说得出口的名字:alt ▷(嵌入的名字 / 地址的末段)。 */
export function imageRefLabel(ref: ImageRef, alt: string): string {
  const text = imageRefAlt(ref, alt)
  if (text) return text
  const source = imageRefAddress(ref)
  const clean = source.split(/[?#]/)[0] ?? source
  return clean.slice(clean.lastIndexOf('/') + 1) || clean
}

/** 名字那一段(嵌在目录里的取最后一段):芯片标签与檐上 meta 用它。 */
export function imageRefName(ref: ImageRef): string {
  if (ref.kind !== 'embed') return ''
  const clean = ref.target.split(/[?#]/)[0] ?? ref.target
  return clean.slice(clean.lastIndexOf('/') + 1) || clean
}
