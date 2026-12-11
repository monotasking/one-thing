import type { CSSProperties } from 'react'
import { resolveIcon } from '../components/icons'
import { useIconAsset } from '../data/icon-pack-source'
import type { IconAsset } from '../data/icon-pack'
import { brandVars, slotOfGlyph, toneVar } from '../data/file-icons'
import type { FileGlyph } from '../data/file-icons'
import s from './FileGlyph.module.css'

export function FileGlyphMark({
  glyph,
  className,
  size = 'sm',
}: {
  glyph: FileGlyph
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
