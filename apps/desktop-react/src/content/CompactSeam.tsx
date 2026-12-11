import { useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { selectEngineBusy, useChatSourceOf } from '../data/chat-source'
import { commandsPort } from '../data/commands-port'
import { formatQuantity } from '../format/quantity'
import { useT, type TFn } from '../i18n'
import { getLogger } from '../services/log'
import { ButtonBase } from '../ui/ButtonBase'
import { Fold } from '../ui/Fold'
import { blockKey } from './assemble/key'
import { markdownToFrame } from './assemble/markdown'
import { BlockView } from './blocks/BlockView'
import type { BlockCtx } from './blocks/registry'
import type { CompactMarker } from './compact/marker'
import { useGeometryReport } from './geometry-report'
import { Seam, SeamBody, SeamCount, SeamFoot, SeamLabel, SeamLine, SeamSentence, type SeamState } from './seam/Seam'
import s from './SegmentView.module.css'

export function CompactSeam({ marker, ctx }: { marker: CompactMarker; ctx: BlockCtx }) {
  const t = useT()
  const fill = marker.progress
    ? Math.min(1, marker.progress.chunk / marker.progress.totalChunks)
    : undefined
  const rootRef = useRef<HTMLDivElement>(null)

  return (
    <Seam
      ref={rootRef}
      data-state={SEAM_STATE[marker.status]}
      data-testid="compact-seam"
      style={fill === undefined ? undefined : ({ '--seam-fill': String(fill) } as CSSProperties)}
    >
      {marker.status === 'completed' ? (
        <CompletedSeam marker={marker} ctx={ctx} t={t} rootRef={rootRef} />
      ) : marker.status === 'failed' ? (
        <FailedSeam marker={marker} sessionId={ctx.sessionId} t={t} />
      ) : (
        <RunningSeam marker={marker} t={t} />
      )}
    </Seam>
  )
}

const SEAM_STATE: Readonly<Record<CompactMarker['status'], SeamState>> = {
  compacting: 'running',
  completed: 'settled',
  failed: 'danger',
}

function RunningSeam({ marker, t }: { marker: CompactMarker; t: TFn }) {
  return (
    <>
      <SeamLine />
      <SeamLabel data-testid="compact-seam-label">
        {t('chat.compactRunning')}
        {marker.progress && (
          <SeamCount>
            {t('chat.compactProgress', {
              chunk: marker.progress.chunk,
              total: marker.progress.totalChunks,
            })}
          </SeamCount>
        )}
      </SeamLabel>
      <SeamLine />
    </>
  )
}

function CompletedSeam({ marker, ctx, t, rootRef }: {
  marker: CompactMarker
  ctx: BlockCtx
  t: TFn
  rootRef: RefObject<HTMLDivElement | null>
}) {
  const report = useGeometryReport()
  const [open, setOpen] = useState(false)
  const label = completedLabel(t, marker)
  if (!marker.summary) {
    return (
      <>
        <SeamLine />
        <SeamLabel data-testid="compact-seam-label">{label}</SeamLabel>
        <SeamLine />
      </>
    )
  }
  return (
    <Fold
      anchored
      open={open}
      onOpenChange={(next) => setOpen(report.toggle({ el: rootRef.current, open: next, durationMs: 0 }))}
    >
      <SeamLine />
      <SeamLabel fold data-testid="compact-seam-label">
        {label}
      </SeamLabel>
      <SeamLine />
      <SeamBody data-testid="compact-seam-summary">
        <CompactSummary text={marker.summary} ctx={ctx} />
      </SeamBody>
      
      <SeamFoot data-testid="compact-seam-foot">{t('chat.compactCollapse')}</SeamFoot>
    </Fold>
  )
}

function CompactSummary({ text, ctx }: { text: string; ctx: BlockCtx }) {
  const id = `${ctx.messageId}#compact`
  const frame = useMemo(() => markdownToFrame(id, text, false), [id, text])
  return (
    <>
      {frame.blocks.map((block, index) => (
        <BlockView
          key={blockKey(id, index, block, frame.offsets[index], frame.ids?.[index])}
          block={block}
          ctx={ctx}
        />
      ))}
    </>
  )
}

function FailedSeam({
  marker,
  sessionId,
  t,
}: {
  marker: CompactMarker
  sessionId?: string
  t: TFn
}) {
  return (
    <>
      <SeamLine />
      
      <SeamLabel data-testid="compact-seam-label">
        {t('chat.compactFailed')}
        
        {sessionId !== undefined && sessionId !== '' && (
          <CompactRetry sessionId={sessionId} t={t} />
        )}
      </SeamLabel>
      <SeamLine />
      {marker.error && (
        <SeamSentence data-testid="compact-seam-error">{marker.error}</SeamSentence>
      )}
    </>
  )
}

function CompactRetry({ sessionId, t }: { sessionId: string; t: TFn }) {
  const busy = useChatSourceOf(sessionId, selectEngineBusy)
  return (
    <ButtonBase
      className={s.seamRetry}
      data-testid="compact-seam-retry"
      disabled={busy}
      onClick={() => {
        if (busy) return
        void retryCompact(sessionId)
      }}
    >
      {t('chat.retry')}
    </ButtonBase>
  )
}

const log = getLogger('chat.compact')

async function retryCompact(sessionId: string): Promise<void> {
  try {
    const port = await commandsPort()
    const response = await port.compactContext(sessionId)
    if (!response?.success) {
      log.warn('compact retry refused', { sessionId, error: response?.error })
    }
  } catch (error) {
    log.warn('compact retry failed', { sessionId }, error)
  }
}

export function completedLabel(t: TFn, marker: CompactMarker): string {
  const parts = [t('chat.compactDone', { n: marker.compactedMessageCount })]
  const before = marker.contextSizeBefore
  const after = marker.retainedContextSize
  if (before !== undefined && after !== undefined) {
    parts.push(t('chat.compactSize', { before: formatQuantity(before), after: formatQuantity(after) }))
  } else if (after !== undefined) {
    parts.push(t('chat.compactRetained', { after: formatQuantity(after) }))
  }
  return parts.join(' · ')
}
