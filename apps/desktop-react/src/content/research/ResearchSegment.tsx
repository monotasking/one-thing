import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useT, type TFn } from '../../i18n'
import { resolveIcon } from '../../components/icons'
import { CARD_FLIP_MS, COPY_FEEDBACK_MS, currentMotionTier } from '../../components/motion'
import { Dots } from '../../ui/Dots'
import { useFlipHeight } from '../../ui/flip-height'
import { Fold, FoldBody, FoldTrigger } from '../../ui/Fold'
import { IconButton } from '../../ui/IconButton'
import { REVEAL_SCOPE, Reveal } from '../../ui/Reveal'
import { Segmented } from '../../ui/Segmented'
import { Tooltip } from '../../ui/Tooltip'
import type { BlockCtx } from '../blocks/registry'
import type {
  ResearchEpisodeModel,
  ResearchQueryGroup,
  ResearchSource,
  ResearchStep,
} from '../model/segments'
import { copyPathAnnouncing } from '../FileActionsMenu'
import { ToolDrawer } from '../tools/ToolDrawer'
import { EXPANDABLE_STATUSES } from '../tools/status'
import { useGeometryReport } from '../geometry-report'
import { sourceStep, stackDomains } from './episode'
import { openSourceUrl } from './open-source'
import { Favicon, FaviconStack } from './Favicon'
import s from './Research.module.css'

const CaretIcon = resolveIcon('ChevronRight')
const SearchIcon = resolveIcon('Search')
const OpenIcon = resolveIcon('Globe')
const CopyIcon = resolveIcon('Copy')
const CheckIcon = resolveIcon('Check')
const RawIcon = resolveIcon('Wrench')

export function ResearchSegment({
  episode,
  id,
  ctx,
}: {
  episode: ResearchEpisodeModel
  id: string
  ctx: BlockCtx
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)
  useFlipHeight(boxRef, episode.running ? 'live' : open ? 'open' : 'closed', FLIP)
  const toggle = useAnchoredToggle(boxRef)

  if (episode.running) {
    return (
      <div ref={boxRef} className={s.episode} data-research-id={id} data-research-live data-slot="research">
        <ResearchLive t={t} episode={episode} />
      </div>
    )
  }

  return (
    <div
      ref={boxRef}
      className={s.episode}
      data-research-id={id}
      data-open={open || undefined}
      data-slot="research"
    >
      <Fold open={open} onOpenChange={(next) => setOpen(toggle(next))}>
        
        <FoldTrigger className={s.head}>
          <FaviconStack domains={stackDomains(episode.sources)} />
          <span className={s.headText}>
            <span className={s.headLabel}>{t('chat.research.label')}</span>
            <span className={s.sep}>·</span>
            {t('chat.research.sources', { n: episode.sources.length })}
            {episode.openedCount > 0 && (
              <>
                <span className={s.sep}>·</span>
                {t('chat.research.readCount', { n: episode.openedCount })}
              </>
            )}
          </span>
          <span className={s.right}>
            {episode.unreadCount > 0 && (
              <span className={s.failed}>{t('chat.research.unread', { n: episode.unreadCount })}</span>
            )}
            {episode.failedSearches > 0 && (
              <span className={s.failed}>
                {t('chat.research.searchFailed', { n: episode.failedSearches })}
              </span>
            )}
            {episode.queries.length > 0 && (
              <span className={s.meta}>
                {t('chat.research.queries', { n: episode.queries.length })}
              </span>
            )}
            <CaretIcon className={s.caret} strokeWidth={2} aria-hidden="true" />
          </span>
        </FoldTrigger>
        <LazyFoldBody open={open}>
          <ResearchList t={t} episode={episode} ctx={ctx} anchorRef={boxRef} />
        </LazyFoldBody>
      </Fold>
    </div>
  )
}

const FLIP = { durVar: '--dur-card-flip', durMs: CARD_FLIP_MS } as const

export function useAnchoredToggle(
  anchorRef: RefObject<HTMLElement | null>,
  boundsRef: RefObject<HTMLElement | null> = anchorRef,
) {
  const report = useGeometryReport()
  return useCallback(
    (open: boolean) =>
      report.toggle({
        el: anchorRef.current,
        height: open ? undefined : boundsRef.current?.getBoundingClientRect().height,
        open,
        durationMs: currentMotionTier() === 'none' ? 0 : CARD_FLIP_MS,
      }),
    [report, anchorRef, boundsRef],
  )
}

function LazyFoldBody({ open, children }: { open: boolean; children: ReactNode }) {
  const [seen, setSeen] = useState(open)
  if (open && !seen) setSeen(true)
  return seen ? <FoldBody>{children}</FoldBody> : null
}

const LIVE_STEPS = 4

function ResearchLive({ t, episode }: { t: TFn; episode: ResearchEpisodeModel }) {
  const shown = episode.trail.slice(-LIVE_STEPS)
  const older = episode.trail.length - shown.length
  const found = episode.sources.length

  return (
    <div className={s.live}>
      <div className={s.liveTop}>
        <FaviconStack domains={stackDomains(episode.sources)} />
        <span className={s.liveFound}>
          {found > 0 ? t('chat.research.found', { n: found }) : t('chat.research.working')}
        </span>
        {episode.trail.length > 0 && (
          <span className={s.liveCount}>{t('chat.research.steps', { n: episode.trail.length })}</span>
        )}
      </div>
      {older > 0 && <div className={s.older}>{t('chat.research.olderSteps', { n: older })}</div>}
      {shown.map((step) => (
        <TrailRow key={step.id} t={t} step={step} />
      ))}
    </div>
  )
}

function TrailRow({ t, step }: { t: TFn; step: ResearchStep }) {
  const what = step.kind === 'search' ? step.query : (step.title ?? step.domain)
  const text = what ?? t('chat.research.working')
  return (
    <div className={s.step} data-step-status={step.status}>
      <span className={s.stepVerb}>
        {t(step.kind === 'search' ? 'chat.research.verbSearch' : 'chat.research.verbRead')}
      </span>
      <span className={s.stepWhat}>
        {step.kind === 'open' && step.domain && <Favicon domain={step.domain} />}
        
        <Tooltip content={text}>
          <span className={s.stepText}>{text}</span>
        </Tooltip>
      </span>
      <span className={s.stepResult}>{stepResult(t, step)}</span>
    </div>
  )
}

function stepResult(t: TFn, step: ResearchStep) {
  if (step.status === 'running') return <Dots />
  if (step.status === 'failed') {
    return (
      <span className={s.failed}>
        {t(step.kind === 'search' ? 'chat.research.stepFailed' : 'chat.research.openFailed')}
      </span>
    )
  }
  if (step.kind === 'open') return t('chat.research.read')
  if (step.resultCount === undefined) return null
  return step.resultCount === 0
    ? t('chat.research.noResults')
    : t('chat.research.resultCount', { n: step.resultCount })
}

type SourceFilter = 'all' | 'read'

export function ResearchList({
  t,
  episode,
  ctx,
  anchorRef,
}: {
  t: TFn
  episode: ResearchEpisodeModel
  ctx: BlockCtx
  anchorRef: RefObject<HTMLElement | null>
}) {
  const [filter, setFilter] = useState<SourceFilter>('all')
  const toggle = useAnchoredToggle(anchorRef)
  const total = episode.sources.length
  const read = episode.openedCount
  const filterable = read > 0 && read < total
  const onlyRead = filterable && filter === 'read'

  return (
    <div className={s.list}>
      {filterable && (
        <div className={s.listTop}>
          <Segmented<SourceFilter>
            label={t('chat.research.filterLabel')}
            value={filter}
            onChange={(next) => {
              toggle(next === 'all')
              setFilter(next)
            }}
            options={[
              { value: 'all', label: t('chat.research.filterAll', { n: total }) },
              { value: 'read', label: t('chat.research.filterRead', { n: read }) },
            ]}
          />
        </div>
      )}
      {episode.groups.map((group) => {
        const visible = onlyRead ? group.sources.filter(isRead).length : group.sources.length
        return (
          <section className={s.group} key={group.id} hidden={onlyRead && visible === 0}>
            <h5 className={s.queryHead}>
              {group.query !== undefined && (
                <SearchIcon className={s.queryIcon} strokeWidth={2} aria-hidden="true" />
              )}
              <span className={s.queryText}>{groupHeadText(t, group)}</span>
              
              {group.sources.length > 0 && (
                <span className={s.queryCount}>
                  {t('chat.research.resultCount', { n: group.sources.length })}
                </span>
              )}
            </h5>
            {group.sources.length === 0 ? (
              <p className={s.groupEmpty}>{t('chat.research.noSources')}</p>
            ) : (
              <ul className={s.sources}>
                {group.sources.map((source) => (
                  <li key={source.id} hidden={onlyRead && !isRead(source)}>
                    <SourceRow t={t} episode={episode} source={source} ctx={ctx} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        )
      })}
    </div>
  )
}

function isRead(source: ResearchSource): boolean {
  return source.openStatus === 'ok'
}

function SourceRow({
  t,
  episode,
  source,
  ctx,
}: {
  t: TFn
  episode: ResearchEpisodeModel
  source: ResearchSource
  ctx: BlockCtx
}) {
  const [open, setOpen] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)
  const toggle = useAnchoredToggle(boxRef)
  useFlipHeight(boxRef, open ? 'open' : 'closed', FLIP)
  const copy = useCopyFeedback(t)

  return (
    <div
      ref={boxRef}
      className={s.source}
      data-source-open={open || undefined}
      data-source-read={isRead(source) || undefined}
      {...REVEAL_SCOPE}
    >
      <Fold open={open} onOpenChange={(next) => setOpen(toggle(next))}>
        <div className={s.sourceRow}>
          
          <Tooltip content={source.url}>
            <FoldTrigger className={s.sourceFace}>
              <Favicon domain={source.domain} size="md" />
              <span className={s.sourceMain}>
                <span className={s.sourceLine1}>
                  <span className={s.sourceTitle}>{source.title ?? source.url}</span>
                  {source.openStatus === 'ok' && (
                    <span className={s.readTag}>{t('chat.research.read')}</span>
                  )}
                  {source.openStatus === 'failed' && (
                    <span className={s.sourceFailed}>{t('chat.research.openFailed')}</span>
                  )}
                </span>
                <span className={s.sourceLine2}>
                  <span className={s.sourceDomain}>{source.domain}</span>
                  {source.excerpt && <span className={s.sourceSnippet}>{source.excerpt}</span>}
                </span>
              </span>
            </FoldTrigger>
          </Tooltip>
          <Reveal className={s.sourceActs}>
            <IconButton
              size="xs"
              look="ink"
              icon={OpenIcon}
              label={t('chat.research.openInBrowser')}
              onClick={() => void openSourceUrl(source.url)}
            />
            <IconButton
              size="xs"
              look="ink"
              icon={copy.copied ? CheckIcon : CopyIcon}
              label={t(copy.copied ? 'common.copied' : 'chat.research.copyLink')}
              onClick={() => copy.run(source.url)}
            />
          </Reveal>
        </div>
        <LazyFoldBody open={open}>
          <SourceDetail t={t} episode={episode} source={source} ctx={ctx} boundsRef={boxRef} />
        </LazyFoldBody>
      </Fold>
    </div>
  )
}

function SourceDetail({
  t,
  episode,
  source,
  ctx,
  boundsRef,
}: {
  t: TFn
  episode: ResearchEpisodeModel
  source: ResearchSource
  ctx: BlockCtx
  boundsRef: RefObject<HTMLElement | null>
}) {
  const [raw, setRaw] = useState(false)
  const rawRef = useRef<HTMLElement>(null)
  const toggle = useAnchoredToggle(rawRef, boundsRef)
  const step = sourceStep(episode, source)
  const hasRaw = step !== undefined && EXPANDABLE_STATUSES.has(step.row.status)

  return (
    <div className={s.detail}>
      {source.excerpt && (
        <p className={s.excerpt}>
          <MarkedText text={source.excerpt} marks={source.excerptMarks} />
        </p>
      )}
      <span className={s.detailUrl}>{source.url}</span>
      {hasRaw && (
        <Fold open={raw} onOpenChange={(next) => setRaw(toggle(next))}>
          
          <FoldTrigger as="span" ref={rawRef} className={s.detailAct}>
            <RawIcon className={s.detailActIcon} strokeWidth={2} aria-hidden="true" />
            {t('chat.research.rawCall')}
          </FoldTrigger>
          <LazyFoldBody open={raw}>
            <ToolDrawer call={step.call} ctx={ctx} raw />
          </LazyFoldBody>
        </Fold>
      )}
    </div>
  )
}

function MarkedText({
  text,
  marks,
}: {
  text: string
  marks: ResearchSource['excerptMarks']
}) {
  if (!marks || marks.length === 0) return <>{text}</>
  const out: ReactNode[] = []
  let at = 0
  for (const [start, end] of marks) {
    if (start < at) continue
    if (start > at) out.push(text.slice(at, start))
    out.push(
      <mark className={s.hit} key={start}>
        {text.slice(start, end)}
      </mark>,
    )
    at = end
  }
  if (at < text.length) out.push(text.slice(at))
  return <>{out}</>
}

interface CopyFeedback {
  copied: boolean
  run: (text: string) => void
}

function useCopyFeedback(t: TFn): CopyFeedback {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const run = useCallback(
    (text: string) => {
      void copyPathAnnouncing(text, t).then((ok) => {
        setCopied(ok)
        clearTimeout(timer.current)
        timer.current = setTimeout(() => setCopied(false), COPY_FEEDBACK_MS)
      })
    },
    [t],
  )
  return { copied, run }
}

function groupHeadText(t: TFn, group: ResearchQueryGroup): string {
  return group.query === undefined ? t('chat.research.direct') : group.query
}
