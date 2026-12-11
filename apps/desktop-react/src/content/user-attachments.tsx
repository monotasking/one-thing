import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { MessageAttachmentMetadata } from '../data/message-attachments'
import { useAttachmentImage, useAttachmentMark } from '../data/attachment-image'
import { useT } from '../i18n'
import { Image as ImageGlyph } from '../components/icons'
import { ReferenceChip } from '../references/ReferenceChip'
import { attachmentReferenceKind } from '../references/kinds/attachment'
import type { AttachmentRef } from '../references/kinds/attachment'
import { ButtonBase } from '../ui/ButtonBase'
import { Tooltip } from '../ui/Tooltip'
import { layoutCardStack, useCardStackOpen } from '../ui/card-stack'
import type { CardStackGeometry } from '../ui/card-stack'
import { ZoomOverlay } from './blocks/shell/ZoomOverlay'
import type { ZoomContent } from './blocks/shell/actions'
import s from './user-attachments.module.css'


function markText(t: ReturnType<typeof useT>): string {
  return t('chat.attachment.gone')
}

const VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi'])

export function isVideoAttachment(a: MessageAttachmentMetadata): boolean {
  if (a.mediaType === 'video' || a.mimeType?.startsWith('video/')) return true
  const dot = a.fileName.lastIndexOf('.')
  return dot >= 0 && VIDEO_EXTENSIONS.has(a.fileName.slice(dot + 1).toLowerCase())
}

export const USER_IMG_THUMB = 88
export const USER_IMG_FOLD_AT = 5
export const USER_IMG_STACK: CardStackGeometry = {
  visible: 3,
  inset: 6,
  offset: 10,
  rotate: 3,
  gap: 8,
  slack: 12,
}

export function isImageAttachment(a: MessageAttachmentMetadata): boolean {
  return a.image !== undefined
}

export function UserFiles({ sessionId, attachments }: { sessionId: string; attachments: readonly MessageAttachmentMetadata[] }) {
  if (!attachments.length) return null
  return (
    <span className={s.files} data-testid="user-attachments">
      {attachments.map((a) => (isVideoAttachment(a) && a.filePath
        ? <span key={a.id} className={s.videoText} data-testid="user-video">{videoRefText(a)}</span>
        : <UserFileChip key={a.id} sessionId={sessionId} attachment={a} />))}
    </span>
  )
}

function videoRefText(a: MessageAttachmentMetadata): string {
  return `[${a.fileName}](${a.filePath})`
}

function UserFileChip({ sessionId, attachment }: { sessionId: string; attachment: MessageAttachmentMetadata }) {
  const t = useT()
  const mark = useAttachmentMark(sessionId, attachment)
  const chip = (
    <ReferenceChip
      kindId={attachmentReferenceKind.id}
      value={{ kind: 'attachmentRef', name: attachment.fileName, path: attachment.filePath } satisfies AttachmentRef}
    />
  )
  if (!mark) return chip
  return (
    <span className={s.fileMarked} data-attachment-mark={mark}>
      {chip}
      <span className={s.mark}>{markText(t)}</span>
    </span>
  )
}

export function UserImages({ sessionId, images, pending = false }: {
  sessionId: string
  images: readonly MessageAttachmentMetadata[]
  pending?: boolean
}) {
  const t = useT()
  const [zoom, setZoom] = useState<ZoomContent | null>(null)
  if (!images.length) return null

  const count = images.length
  const shape = count === 1 ? 'single' : count < USER_IMG_FOLD_AT ? 'row' : 'stack'
  const tile = (a: MessageAttachmentMetadata) => (
    <ImageTile
      sessionId={sessionId}
      attachment={a}
      shape={shape === 'single' ? 'single' : 'thumb'}
      onZoom={(src) => setZoom({ image: { src, alt: a.fileName } })}
    />
  )

  return (
    <div
      className={[s.images, pending && s.pending].filter(Boolean).join(' ')}
      data-testid="user-images"
      data-shape={shape}
      role="group"
      aria-label={t('chat.images.group', { count })}
    >
      {shape === 'stack' ? (
        <ImageStack images={images} renderTile={tile} />
      ) : (
        images.map((a) => <span key={a.id} className={s.cell}>{tile(a)}</span>)
      )}
      {zoom !== null && <ZoomOverlay content={zoom} onClose={() => setZoom(null)} />}
    </div>
  )
}

function ImageStack({ images, renderTile }: {
  images: readonly MessageAttachmentMetadata[]
  renderTile: (a: MessageAttachmentMetadata) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const stackRef = useRef<HTMLDivElement>(null)
  const gesture = useCardStackOpen(stackRef, open, setOpen)
  const layout = layoutCardStack(
    images.map((a) => ({ id: a.id, width: USER_IMG_THUMB })),
    open,
    USER_IMG_STACK,
  )
  const byId = new Map(images.map((a) => [a.id, a]))

  return (
    <div
      ref={stackRef}
      className={open ? `${s.stack} ${s.stackOpen}` : s.stack}
      data-open={open || undefined}
      style={{ width: layout.stackWidth === null ? `min(${layout.rowWidth}px, 100%)` : `${layout.stackWidth}px` }}
      {...gesture}
    >
      <div className={s.stackRow} style={{ width: `${layout.rowWidth}px` }}>
        {layout.cards.map((card) => {
          const a = byId.get(card.id)
          if (!a) return null
          return (
            <span
              key={card.id}
              className={card.hidden ? `${s.stackCard} ${s.stackHidden}` : s.stackCard}
              style={{ left: `${card.left}px`, transform: `rotate(${card.rotate}deg)`, zIndex: card.zIndex }}
            >
              {renderTile(a)}
            </span>
          )
        })}
      </div>
      
      <span className={open ? `${s.count} ${s.countHidden}` : s.count} aria-hidden="true">
        {images.length}
      </span>
    </div>
  )
}

function ImageTile({ sessionId, attachment, shape, onZoom }: {
  sessionId: string
  attachment: MessageAttachmentMetadata
  shape: 'single' | 'thumb'
  onZoom: (src: string) => void
}) {
  const t = useT()
  const image = useAttachmentImage(sessionId, attachment)
  const [failedSrc, setFailedSrc] = useState<string>()
  const failed = image.src !== undefined && failedSrc === image.src
  const cls = [s.tile, shape === 'single' ? s.single : s.thumb]

  if (image.status === 'loading') {
    return <span className={[...cls, s.placeholder].join(' ')} aria-busy="true" />
  }

  if (image.src && !failed) {
    const src = image.src
    return (
      <Tooltip content={attachment.fileName}>
        <ButtonBase
          className={[...cls, s.ready].join(' ')}
          aria-label={t('chat.image.view', { name: attachment.fileName })}
          onClick={() => onZoom(src)}
        >
          <img
            className={s.img}
            src={src}
            alt={attachment.fileName}
            loading="lazy"
            decoding="async"
            onError={() => setFailedSrc(src)}
          />
          {image.mark ? (
            <span className={s.tileMark} data-attachment-mark={image.mark}>
              {markText(t)}
            </span>
          ) : null}
        </ButtonBase>
      </Tooltip>
    )
  }

  const body = (
    <>
      <ImageGlyph className={s.glyph} strokeWidth={1.75} aria-hidden="true" />
      <span className={s.name}>{attachment.fileName}</span>
      {image.mark ? (
        <span className={s.mark} data-attachment-mark={image.mark}>
          {markText(t)}
        </span>
      ) : null}
    </>
  )
  const path = attachment.filePath
  if (path) {
    return (
      <Tooltip content={t('block.image.loadFailed')}>
        <ButtonBase
          className={[...cls, s.honest].join(' ')}
          aria-label={t('chat.ref.openFile', { path: attachment.fileName })}
          onClick={() => attachmentReferenceKind.open?.({ kind: 'attachmentRef', name: attachment.fileName, path }, {})}
        >
          {body}
        </ButtonBase>
      </Tooltip>
    )
  }
  return (
    <Tooltip content={t('block.image.loadFailed')}>
      <span className={[...cls, s.honest].join(' ')}>{body}</span>
    </Tooltip>
  )
}
