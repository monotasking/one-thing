import { useState } from 'react'
import { useT } from '../../../i18n'
import { Tooltip } from '../../../ui/Tooltip'
import { Image as ImageGlyph } from '../../../components/icons'
import type { InlineNode } from '../../model/inline'
import { displayAlt } from '../kinds/image/alt'
import { imageRefAddress, imageRefLabel } from '../asset/image-ref'
import { resolveAssetRef } from '../asset/resolve'
import { useMediaImage } from '../../../data/media-image'
import { useLocalImage } from '../../../data/local-image'
import { useObsidianEmbed } from '../../../data/obsidian-embed'
import { fileUrlOf } from '../../../data/viewer-kinds'
import { useReferenceHost } from '../../../references/host-context'
import s from './InlineRun.module.css'

export function InlineImage({ node }: { node: Extract<InlineNode, { type: 'image' }> }) {
  const t = useT()
  const host = useReferenceHost()
  const baseDir = host.cwd
  const resolution = resolveAssetRef(node.ref, { baseDir })

  const media = useMediaImage(resolution.status === 'media' ? resolution.fileName : undefined)
  const embed = useObsidianEmbed(
    resolution.status === 'embed' ? baseDir : undefined,
    resolution.status === 'embed' ? resolution.target : undefined,
  )
  const embedPath = embed.status === 'ready' ? embed.path : undefined
  const local = useLocalImage(embedPath ?? (resolution.status === 'ready' ? resolution.path : undefined))

  const label = displayAlt(imageRefLabel(node.ref, node.alt))
  const hasSrc = embedPath !== undefined
    || resolution.status === 'ready'
    || (resolution.status === 'media' && media.status === 'ready')
  const baseSrc = !hasSrc
    ? undefined
    : embedPath
      ? fileUrlOf(embedPath)
      : resolution.status === 'ready'
        ? resolution.src
        : resolution.status === 'media'
          ? media.src
          : undefined
  const src = local.status === 'ready' ? local.src : local.status === 'loading' ? undefined : baseSrc

  const [failedSrc, setFailedSrc] = useState<string>()
  if (src !== undefined && failedSrc !== src) {
    return (
      <Tooltip content={imageRefAddress(node.ref)}>
        <img
          className={s.inlineImage}
          data-testid="inline-image"
          src={src}
          alt={label}
          onError={() => setFailedSrc(src)}
        />
      </Tooltip>
    )
  }

  return (
    <Tooltip content={imageRefAddress(node.ref)}>
      
      <span className={s.image} aria-label={t('block.image.inline', { alt: label })}>
        <ImageGlyph className={s.imageGlyph} strokeWidth={1.75} aria-hidden="true" />
        {label}
      </span>
    </Tooltip>
  )
}
