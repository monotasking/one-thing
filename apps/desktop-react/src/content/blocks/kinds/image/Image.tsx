import { useState, type CSSProperties } from 'react'
import { useT, type TFn } from '../../../../i18n'
import { Button } from '../../../../ui/Button'
import { Image as ImageGlyph } from '../../../../components/icons'
import type { BlockModel } from '../../../model/blocks'
import type { BlockCtx } from '../../registry'
import { resolveAssetRef } from '../../asset/resolve'
import { allowHost } from '../../asset/remote-policy'
import { knownSize, rememberSize } from '../../asset/dimensions'
import { useMediaImage } from '../../../../data/media-image'
import { useLocalImage } from '../../../../data/local-image'
import { useObsidianEmbed } from '../../../../data/obsidian-embed'
import { fileUrlOf } from '../../../../data/viewer-kinds'
import { imageRefAddress, imageRefAlt } from '../../asset/image-ref'
import { displayAlt } from './alt'
import s from './Image.module.css'

type ImageModel = Extract<BlockModel, { kind: 'image' }>

export function BlockImage({ model, ctx }: { model: ImageModel; ctx: BlockCtx }) {
  const t = useT()
  const [, bump] = useState(0)
  const resolution = resolveAssetRef(model.ref, { baseDir: ctx.baseDir })
  const src = resolution.status === 'ready' ? resolution.src : undefined
  const media = useMediaImage(resolution.status === 'media' ? resolution.fileName : undefined)
  const embed = useObsidianEmbed(
    resolution.status === 'embed' ? ctx.baseDir : undefined,
    resolution.status === 'embed' ? resolution.target : undefined,
  )
  const embedPath = embed.status === 'ready' ? embed.path : undefined
  const local = useLocalImage(embedPath ?? (resolution.status === 'ready' ? resolution.path : undefined))
  const alt = displayAlt(imageRefAlt(model.ref, model.alt))

  if (resolution.status === 'gated') {
    return (
      <div className={s.gate}>
        <ImageGlyph className={s.gateGlyph} strokeWidth={1.75} aria-hidden="true" />
        {alt && <span className={s.gateAlt}>{alt}</span>}
        <span className={s.gateHost}>{t('block.image.remote', { host: resolution.host })}</span>
        <Button
          onClick={() => {
            allowHost(resolution.host)
            bump((n) => n + 1)
          }}
        >
          {t('block.image.load')}
        </Button>
      </div>
    )
  }

  if (resolution.status === 'unresolvable') {
    return (
      <HonestLine
        t={t}
        alt={alt}
        address={imageRefAddress(model.ref)}
        messageKey={resolution.reason === 'no-base' ? 'block.image.noBase' : 'block.image.badScheme'}
      />
    )
  }

  if (resolution.status === 'media') {
    if (media.status === 'unavailable') {
      return <HonestLine t={t} alt={alt} address={imageRefAddress(model.ref)} messageKey="block.image.loadFailed" />
    }
    const address = imageRefAddress(model.ref)
    return <LoadedImage key={address} t={t} src={media.src} sizeKey={address} alt={alt} address={address} />
  }

  if (resolution.status === 'embed' && (embed.status === 'missing' || embed.status === 'unavailable')) {
    return (
      <HonestLine
        t={t}
        alt={alt}
        address={resolution.target}
        messageKey={ctx.baseDir ? 'block.image.embedMissing' : 'block.image.noBase'}
      />
    )
  }

  const fileSrc = embedPath ? fileUrlOf(embedPath) : src
  const localSrc = local.status === 'ready' ? local.src : local.status === 'loading' ? undefined : fileSrc
  const mountKey = resolution.status === 'embed' ? `embed:${resolution.target}` : src
  return <LoadedImage key={mountKey} t={t} src={localSrc} sizeKey={fileSrc ?? ''} alt={alt} address={imageRefAddress(model.ref)} />
}

function LoadedImage({
  t,
  src,
  sizeKey,
  alt,
  address,
}: {
  t: TFn
  src: string | undefined
  sizeKey: string
  alt: string
  address: string
}) {
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)

  if (failed) {
    return <HonestLine t={t} alt={alt} address={address} messageKey="block.image.loadFailed" />
  }

  const size = knownSize(sizeKey)
  const reserving = !loaded
  const style =
    reserving && size
      ? ({ '--img-ratio': `${size.w} / ${size.h}`, '--img-w': `${size.w}px` } as CSSProperties)
      : undefined

  return (
    <div className={s.canvas}>
      <div
        className={s.frame}
        data-testid="block-image-frame"
        data-reserve={reserving ? (size ? 'sized' : 'blank') : undefined}
        style={style}
      >
        {src !== undefined && (
          <img
            className={s.image}
            data-testid="block-image"
            data-state={loaded ? 'ready' : 'loading'}
            src={src}
            alt={alt}
            onLoad={(e) => {
              rememberSize(sizeKey, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)
              setLoaded(true)
            }}
            onError={() => setFailed(true)}
          />
        )}
      </div>
    </div>
  )
}

function HonestLine({
  t,
  alt,
  address,
  messageKey,
}: {
  t: TFn
  alt: string
  address: string
  messageKey: 'block.image.noBase' | 'block.image.badScheme' | 'block.image.loadFailed' | 'block.image.embedMissing'
}) {
  return (
    <span className={s.failureLine} role="note">
      {alt && <span className={s.failureAlt}>{alt}</span>}
      {t(messageKey)}
      <span className={s.failureReason}>{address}</span>
    </span>
  )
}
