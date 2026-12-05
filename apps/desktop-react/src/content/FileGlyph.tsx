import type { CSSProperties } from 'react'
import { resolveIcon } from '../components/icons'
import { useIconAsset } from '../data/icon-pack-source'
import type { IconAsset } from '../data/icon-pack'
import { brandVars, slotOfGlyph, toneVar } from '../data/file-icons'
import type { FileGlyph } from '../data/file-icons'
import s from './FileGlyph.module.css'

/**
 * 类型标识的**唯一画法** —— 一处判别联合,两种形(字标 | lucide 图标)。
 *
 * 判据与两张表在 `data/file-icons.ts`(纯模块);这里只把它交出来的名字兑成
 * 组件与 CSS 变量引用。**色值一个字面量都不在这里**:字标那一对由 `brandVars`
 * 给(值在 tokens.css 的数据节),图标那一枚由 `toneVar` 给。
 *
 * ── 图标包(2026-11-25)────────────────────────────────────────────────────
 * 画之前先问一句「这个槽位有没有包」(`data/icon-pack-source` 的 `useIconAsset`)。
 * 有就画包;没有才落回今天的字标 / lucide。包是**数据**(`data:image/...`),
 * 这里只把它当 `<img>` 或 CSS mask 用 —— 不拼 SVG 字符串、不注 DOM,第三方
 * 内容永远进不了渲染层的语法位置。
 *
 * 这条顺序是「包只覆盖」的兑现:包缺槽位就落回内置包,内置包也没有才落回
 * lucide —— 所以一只包可以只换文件夹,不动文件类型。
 *
 * `size` 只影响**图标那一形**:详情浮层与查看器檐上那枚图标当主体用,要大一档;
 * 正文里的行内链接再小一档(`inline`)。字标两处一样大 —— 它是几个字母,放大
 * 反而读成一块色斑;`inline` 那一档例外:正文行里装不下 20px 的方章,压到 1em。
 */
export function FileGlyphMark({
  glyph,
  className,
  size = 'sm',
}: {
  glyph: FileGlyph
  /** 槽位类名(宽高由消费方的排版说了算 —— 它是那一行 / 那一条檐的一格)。 */
  className?: string
  size?: 'sm' | 'lg' | 'inline'
}) {
  const asset = useIconAsset(slotOfGlyph(glyph))
  if (asset) {
    const color = glyph.kind === 'brand' ? brandVars(glyph.brand).bg : toneVar(glyph.tone)
    return (
      <span className={className} aria-hidden="true">
        <PackMark asset={asset} color={color} size={size} />
      </span>
    )
  }

  if (glyph.kind === 'brand') {
    const { bg, fg } = brandVars(glyph.brand)
    const mark = size === 'inline' ? `${s.ext} ${s.extInline}` : s.ext
    return (
      <span
        className={className ? `${className} ${mark}` : mark}
        style={{ background: bg, color: fg } as CSSProperties}
        data-ext={glyph.label}
        aria-hidden="true"
      />
    )
  }
  const Icon = resolveIcon(glyph.icon)
  return (
    <span className={className} aria-hidden="true">
      <Icon
        className={
          size === 'lg' ? `${s.icon} ${s.iconLg}` : size === 'inline' ? `${s.icon} ${s.iconInline}` : s.icon
        }
        style={{ color: toneVar(glyph.tone) } as CSSProperties}
        strokeWidth={1.75}
      />
    </span>
  )
}

/**
 * 包里的一个槽位。`mask` 是单色形状:壳用 tone 染色,主题明暗与强调色自动跟上;
 * `image` 是彩色图,原样交给 `<img>`。两层都不解释 SVG 内容。
 */
function PackMark({ asset, color, size }: { asset: IconAsset; color: string; size: 'sm' | 'lg' | 'inline' }) {
  const box = size === 'lg' ? s.packLg : size === 'inline' ? s.packInline : s.packSm
  if (asset.kind === 'image') {
    return <img className={`${s.packImage} ${box}`} src={asset.src} alt="" draggable={false} />
  }
  return (
    <span
      className={`${s.packMask} ${box}`}
      style={{
        backgroundColor: color,
        WebkitMaskImage: `url("${asset.src}")`,
        maskImage: `url("${asset.src}")`,
        WebkitMaskSize: 'contain',
        maskSize: 'contain',
        WebkitMaskRepeat: 'no-repeat',
        maskRepeat: 'no-repeat',
        WebkitMaskPosition: 'center',
        maskPosition: 'center',
      } as CSSProperties}
    />
  )
}
