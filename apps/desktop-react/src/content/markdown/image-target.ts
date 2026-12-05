import type { ImageRef } from '../model/blocks'

/**
 * 一条地址指向的**是不是一张图**(2026-11-27)。
 *
 * 两处读者:`to-inline` 拿它把「链接指向一张图」认成一张图(`[系统架构图](x.png)`
 * 直接画出来,而不是一枚点了才打开的链接);`wiki-embed` 拿它判 `![[x.png]]` 里包的
 * 是不是图。**一份扩展名表,两处读** —— 两处各写一张表迟早一张认 png、一张不认。
 *
 * 没有扩展名的地址(图床、shields 徽章那种 `/badge/Electron-39-…`)一个字都不猜:
 * 它是「一条链接」,不是「一张图」;真要显示就写成 `![](…)`。
 */
const IMAGE_TARGET = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i

/** 这个目标名(可带目录、可带 `%20`)是不是一张图。query / hash 不参与判。 */
export function isImageTarget(value: string): boolean {
  const cut = value.trim().split(/[?#]/)[0] ?? ''
  return cut !== '' && IMAGE_TARGET.test(cut)
}

/** 一条**链接**的地址指向一张图吗;是就交一个 `url` 的 ImageRef(原样,不解码)。 */
export function imageRefOfHref(href: string): ImageRef | undefined {
  const trimmed = href.trim()
  if (!trimmed || trimmed.startsWith('#')) return undefined
  return isImageTarget(trimmed) ? { kind: 'url', url: trimmed } : undefined
}
