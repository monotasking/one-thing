import { useRef } from 'react'
import { useOverlaySurface } from '../../ui/overlay-layer'
import { createPortal } from 'react-dom'
import { Clock, Folder, GitBranch } from '../../components/icons'
import { statusQuery, useChangesLive, type GitStatusView } from '../../data/changes-source'
import { useHomeDir } from '../../data/home-dir'
import { useQuery } from '../../data/kernel'
import { plural, useT, type TFn } from '../../i18n'
import { canRunClientActions, openLocalPath } from '../../platform/host'
import { notify } from '../../services/notify'
import { Button } from '../../ui/Button'
import { useFloatPosition, type FloatPosition } from '../../ui/float'
import { PendingTitle } from '../../ui/PendingTitle'
import { PathText } from '../../ui/PathText'
import { dirHeadOf } from '../sidebar-model'
import { usePreviewAnchor } from './preview-hover'
import s from './DirPreview.module.css'

export interface DirPreviewRecent {
  readonly title: string
  readonly pending: boolean
  readonly time: string
}

interface DirPreviewFacts {
  readonly dir: string
  readonly recent: DirPreviewRecent | null
  readonly onEnter: () => void
  readonly onLeave: () => void
}

function tokenPx(name: string): number {
  return Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0
}

function spacedAround(anchor: DOMRect): DOMRect {
  const gap = tokenPx('--preview-gap')
  return new DOMRect(anchor.left - gap, anchor.top - tokenPx('--preview-lift'), anchor.width + gap * 2, anchor.height)
}

function bridgeOf(anchor: DOMRect, pos: FloatPosition) {
  const gap = tokenPx('--preview-gap')
  return { left: pos.flipped ? anchor.left - gap : anchor.right, top: anchor.top, width: gap, height: anchor.height }
}

function changesText(view: GitStatusView, t: TFn): string {
  const count = view.files?.length ?? 0
  if (count === 0) return t('dirPreview.noChanges')
  return t(plural(count, 'dirPreview.changesOne', 'dirPreview.changes'), { count })
}

function OpenButton({ dir }: { dir: string }) {
  const t = useT()
  const open = async () => {
    const done = await openLocalPath(dir)
    if (done.ok || done.reason === 'unsupported') return
    notify({ level: 'error', source: 'expose.dirPreview', title: t('dirPreview.openFailed'), detail: done.error })
  }
  return (
    <Button variant="outline" size="xs" className={s.open} data-testid="dir-preview-open" onClick={() => void open()}>
      {t('dirPreview.open')}
    </Button>
  )
}

function BranchLine({ dir }: { dir: string }) {
  const t = useT()
  useChangesLive(dir)
  const status = useQuery(statusQuery.get(dir))
  const view = status.data
  if (view === undefined) return status.error === undefined ? <div className={s.line} data-pending="" aria-hidden="true" /> : null
  if (!view.repo) return null
  const where = view.branch ?? (view.head ? t('dirPreview.commit', { head: view.head }) : null)
  return (
    <div className={s.line} data-testid="dir-preview-branch">
      <GitBranch className={s.icon} aria-hidden="true" />
      <span className={s.text}>
        {where && <span className={s.main}>{where}</span>}
        <span className={s.meta}>{changesText(view, t)}</span>
      </span>
    </div>
  )
}

function DirPreviewCard({ dir, recent, anchor, closing, onEnter, onLeave }: DirPreviewFacts & { anchor: DOMRect; closing: boolean }) {
  const t = useT()
  const home = useHomeDir()
  const ref = useRef<HTMLDivElement>(null)
  // 浮层层:预览画进叠在网页之上的透明视图,网页不用让位(`ui/overlay-layer.ts`)。
  const overlay = useOverlaySurface({ follow: true })
  const pos = useFloatPosition(ref, { kind: 'rect', get: () => spacedAround(anchor), place: 'right-start' })
  const bridge = closing ? null : bridgeOf(anchor, pos)
  const name = dirHeadOf(dir).name
  const originY = anchor.top + anchor.height / 2 - pos.top

  return createPortal(
    <>
      {bridge && (
        <div
          className={s.bridge}
          style={{ left: bridge.left, top: bridge.top, width: bridge.width, height: bridge.height }}
          onPointerEnter={onEnter}
          onPointerLeave={onLeave}
          aria-hidden="true"
        />
      )}
      <div
        ref={ref}
        className={s.preview}
        role="group"
        aria-label={name}
        data-testid="dir-preview"
        data-side={pos.flipped ? 'left' : 'right'}
        data-closing={closing || undefined}
        style={{ left: pos.left, top: pos.top, transformOrigin: `${pos.flipped ? 'right' : 'left'} ${originY}px` }}
        onPointerEnter={onEnter}
        onPointerLeave={onLeave}
      >
        <div className={s.head}>
          <div className={s.titleRow}>
            <Folder className={s.icon} aria-hidden="true" />
            <span className={s.name}>{name}</span>
            {canRunClientActions() && <OpenButton dir={dir} />}
          </div>
          <div className={s.path} data-testid="dir-preview-path">
            <PathText path={dir} home={home} keepSegments />
          </div>
        </div>
        {recent && (
          <div className={s.facts}>
            <BranchLine dir={dir} />
            <div className={s.line} data-testid="dir-preview-recent">
              <Clock className={s.icon} aria-hidden="true" />
              <span className={s.text}>
                <span className={s.main}>
                  <PendingTitle pending={recent.pending} pendingLabel={t('session.naming')}>{recent.title}</PendingTitle>
                </span>
                <span className={s.meta}>{recent.time}</span>
              </span>
            </div>
          </div>
        )}
      </div>
    </>,
    overlay?.root ?? document.body,
  )
}

export function DirPreview({ anchor, ...facts }: DirPreviewFacts & { anchor: DOMRect | null }) {
  const shown = usePreviewAnchor(anchor)
  if (!shown.anchor) return null
  return <DirPreviewCard {...facts} anchor={shown.anchor} closing={shown.closing} />
}
