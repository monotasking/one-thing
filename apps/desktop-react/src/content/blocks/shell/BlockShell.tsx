import { Suspense, useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useT, type MessageKey, type TFn } from '../../../i18n'
import { ButtonBase } from '../../../ui/ButtonBase'
import { IconButton } from '../../../ui/IconButton'
import { Menu, MenuItem } from '../../../ui/Menu'
import { resolveIcon } from '../../../components/icons'
import type { BlockModel } from '../../model/blocks'
import type { BlockAction, BlockChrome, BlockCtx, BlockDef } from '../registry'
import { BlockErrorBoundary } from './BlockErrorBoundary'
import { SourceView } from './SourceView'
import { ZoomOverlay } from './ZoomOverlay'
import { COPY_FEEDBACK_MS } from '../../../components/motion'
import { announce } from '../../../ui/a11y/live-region'
import {
  blockActionIconName,
  blockActionLabelKey,
  isBlockActionRunnable,
  runBlockAction,
  type ZoomContent,
} from './actions'
import { blockRunPort } from './run-port'
import { clampMeasurer } from './clamp-measurer'
import { readBlockLoader } from './loader'
import { blockSourceText } from './source'
import s from './BlockShell.module.css'

const MoreIcon = resolveIcon('Ellipsis')

interface LabelledAction {
  action: BlockAction
  labelKey: MessageKey
}

export function BlockShell({
  def,
  model,
  ctx,
}: {
  def: BlockDef
  model: BlockModel
  ctx: BlockCtx
}) {
  const t = useT()
  const [sourceOpen, setSourceOpen] = useState(false)
  const toggleSource = useCallback(() => setSourceOpen((open) => !open), [])
  const [zoom, setZoom] = useState<ZoomContent | null>(null)
  const closeZoom = useCallback(() => setZoom(null), [])

  const body = sourceOpen ? (
    <SourceView source={blockSourceText(model)} />
  ) : (
    <BlockBody def={def} model={model} ctx={ctx} />
  )

  const guarded = (
    <BlockErrorBoundary
      where={`block:${model.kind}@${ctx.messageId}`}
      fallback={(error) => <BlockFailure t={t} model={model} error={error} />}
    >
      <Suspense fallback={<div className={s.skeleton} aria-hidden="true" />}>{body}</Suspense>
    </BlockErrorBoundary>
  )

  if (def.presentation === 'flow') return guarded

  const chrome = def.chrome?.(model)
  const actions = (def.actions?.(model, ctx) ?? []).flatMap((action) => {
    const labelKey = blockActionLabelKey(action, sourceOpen)
    return labelKey && isBlockActionRunnable(action) ? [{ action, labelKey }] : []
  })

  return (
    <section
      className={s.block}
      data-block-kind={model.kind}
      data-slot="block"
      data-geometry={def.stream.geometry}
      data-eave={def.eave ?? 'bar'}
      data-flush={def.flush ? '' : undefined}
    >
      {(chrome || actions.length > 0) && (
        <header className={def.eave === 'hover' ? s.hoverEave : s.eave}>
          <span className={s.ident}>
            {chrome?.id && <span className={s.id}>{chrome.id}</span>}
            {chrome?.meta && <span className={s.meta}>{chrome.meta}</span>}
          </span>
          {chrome?.stat && <DiffStat stat={chrome.stat} />}
          {chrome?.title && <span className={s.title}>{chrome.title}</span>}
          {actions.length > 0 && (
            <BlockActions
              t={t}
              actions={actions}
              ctx={ctx}
              sourceOpen={sourceOpen}
              front={def.frontActions ?? 2}
              onToggleSource={toggleSource}
              onZoom={setZoom}
            />
          )}
        </header>
      )}
      {def.fullHeight ? (
        <div className={`${s.body} ${s.bodyExpanded}`}>{guarded}</div>
      ) : (
        <ClampedBody t={t}>{guarded}</ClampedBody>
      )}
      {zoom !== null && <ZoomOverlay content={zoom} onClose={closeZoom} />}
    </section>
  )
}

function DiffStat({ stat }: { stat: NonNullable<BlockChrome['stat']> }) {
  return (
    <span className={s.stat}>
      <span className={s.statAdd}>+{stat.add}</span>
      <span className={s.statDel}>−{stat.del}</span>
    </span>
  )
}

function BlockBody({ def, model, ctx }: { def: BlockDef; model: BlockModel; ctx: BlockCtx }) {
  readBlockLoader(def)
  const Component = def.Component
  return <Component model={model} ctx={ctx} />
}

function BlockFailure({ t, model, error }: { t: TFn; model: BlockModel; error: Error }) {
  return (
    <div className={s.failure} role="note">
      <span className={s.failureLine}>
        {t('block.renderFailed')}
        <span className={s.failureReason}>{error.message}</span>
      </span>
      <SourceView source={blockSourceText(model)} />
    </div>
  )
}

function BlockActions({
  t,
  actions,
  ctx,
  sourceOpen,
  front: budget,
  onToggleSource,
  onZoom,
}: {
  t: TFn
  actions: LabelledAction[]
  ctx: BlockCtx
  sourceOpen: boolean
  front: 1 | 2
  onToggleSource: () => void
  onZoom: (content: ZoomContent) => void
}) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [copied, setCopied] = useState<{ key: string; ok: boolean } | null>(null)
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const front = actions.slice(0, budget)
  const rest = actions.slice(budget)

  const run = (action: BlockAction, key?: string) => {
    void runBlockAction(action, {
      toggleSource: onToggleSource,
      openZoom: onZoom,
      runScript: (request) =>
        blockRunPort()!.run({ ...request, sessionId: ctx.sessionId, baseDir: ctx.baseDir }),
    }).then((ok) => {
      if (ok === undefined) return
      announce(t(ok ? 'common.copied' : 'common.copyFailed'))
      if (!key) return
      setCopied({ key, ok })
      clearTimeout(copiedTimer.current)
      copiedTimer.current = setTimeout(() => setCopied(null), COPY_FEEDBACK_MS)
    })
  }

  return (
    <span className={s.actions}>
      {front.map((entry, index) => {
        const key = `${entry.action.verb}:${index}`
        const fed = copied?.key === key
        const iconName = fed
          ? copied.ok
            ? 'Check'
            : 'TriangleAlert'
          : blockActionIconName(entry.action, sourceOpen)
        return (
          <IconButton
            key={key}
            icon={resolveIcon(iconName)}
            size="xs"
            look="ink"
            label={t(fed ? (copied.ok ? 'common.copied' : 'common.copyFailed') : entry.labelKey)}
            data-copied={fed ? '' : undefined}
            onClick={() => run(entry.action, key)}
          />
        )
      })}
      {rest.length > 0 && (
        <IconButton
          icon={MoreIcon}
          size="xs"
          look="ink"
          label={t('block.actions')}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            setMenu({ x: r.left, y: r.bottom })
          }}
        />
      )}
      {menu && (
        <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)} label={t('block.actions')}>
          {rest.map((entry, index) => (
            <MenuItem
              key={`${entry.action.verb}:${index}`}
              onClick={() => {
                run(entry.action)
                setMenu(null)
              }}
            >
              {t(entry.labelKey)}
            </MenuItem>
          ))}
        </Menu>
      )}
    </span>
  )
}

export function ClampedBody({ t, children }: { t: TFn; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const [overflows, setOverflows] = useState(false)
  const [expanded, setExpanded] = useState(false)

  useLayoutEffect(() => {
    const el = ref.current
    const box = inner.current
    if (!el || !box || expanded) return
    if (typeof ResizeObserver === 'undefined') {
      setOverflows(el.scrollHeight > el.clientHeight + 1)
      return
    }
    clampMeasurer.observe(box, el, setOverflows)
    return () => clampMeasurer.unobserve(box)
  }, [expanded])

  const bodyClass = expanded
    ? `${s.body} ${s.bodyExpanded}`
    : overflows
      ? `${s.body} ${s.bodyClamped}`
      : s.body

  return (
    <>
      <div ref={ref} className={bodyClass}>
        <div ref={inner}>{children}</div>
      </div>
      {overflows && (
        <ButtonBase className={s.expand} onClick={() => setExpanded((v) => !v)}>
          {t(expanded ? 'block.collapse' : 'block.expand')}
        </ButtonBase>
      )}
    </>
  )
}
