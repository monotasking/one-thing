import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useT } from '../../i18n'
import { BlockView } from '../blocks/BlockView'
import { blockKey } from '../assemble/key'
import type { BlockCtx } from '../blocks/registry'
import { fetchChatToolResult, useChatSourceOf } from '../../data/chat-source'
import { formatBytes } from '../../format/quantity'
import { pageResultKey, type PageResultReference } from '../../data/page-results'
import type { ProjectedToolCall } from '../model/segments'
import type { ToolProgress } from './card'
import { resolveToolPresenter } from './presenter'
import { toolFaultText, toolOutputText, toolResultReference } from './result'
import s from './ToolDrawer.module.css'

export function ToolDrawer({
  call,
  ctx,
  live = false,
  progress,
  raw = false,
}: {
  call: ProjectedToolCall
  ctx: BlockCtx
  raw?: boolean
  live?: boolean
  progress?: ToolProgress
}) {
  const t = useT()

  const { blocks, mode, output } = useMemo(() => {
    const presenter = resolveToolPresenter(call)
    const mode = raw ? undefined : presenter.drawer?.(call)
    return mode === 'output'
      ? { blocks: [], mode, output: toolOutputText(call) }
      : { blocks: presenter.detail(call), mode, output: undefined }
  }, [call, raw])
  const bare = mode !== undefined
  const args = useMemo(() => (bare ? [] : argumentRows(call)), [bare, call])
  const deferred = toolResultReference(call)
  const fault = toolFaultText(call)

  const keyBase = `tool:${call.id}`

  const tail = live ? progress?.outputTail : undefined

  if (mode === 'output') {
    const body = fault ?? output
    return (
      <div className={s.drawer} data-bare="true" data-output="true">
        {deferred ? (
          <DeferredSlot ctx={ctx} reference={deferred} />
        ) : tail ? (
          <LiveOutput text={tail} className={s.well} />
        ) : body ? (
          <pre className={s.well} data-tool-fault={fault !== undefined ? 'true' : undefined}>
            {body}
          </pre>
        ) : null}
      </div>
    )
  }

  return (
    <div className={s.drawer} data-bare={bare || undefined}>
      {args.length > 0 && (
        <section className={s.section}>
          <h4 className={s.label}>{t('chat.tool.arguments')}</h4>
          <dl className={s.args}>
            {args.map(([name, value]) => (
              <div className={s.argRow} key={name}>
                <dt className={s.argName}>{name}</dt>
                <dd className={s.argValue}>{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {tail && (
        <section className={s.section}>
          <h4 className={s.label}>{t('chat.tool.liveOutput')}</h4>
          <LiveOutput text={tail} />
        </section>
      )}

      {fault !== undefined && (
        <section className={s.section}>
          <h4 className={s.label}>{t('chat.tool.fault')}</h4>
          <pre className={s.well} data-tool-fault="true">
            {fault}
          </pre>
        </section>
      )}

      <section className={s.section}>
        <h4 className={s.label}>{t('chat.tool.result')}</h4>
        {deferred ? (
          <DeferredSlot ctx={ctx} reference={deferred} />
        ) : blocks.length === 0 ? (
          null
        ) : (
          blocks.map((block, index) => (
            <BlockView key={blockKey(keyBase, index, block)} block={block} ctx={ctx} />
          ))
        )}
      </section>
    </div>
  )
}

function DeferredSlot({ ctx, reference }: { ctx: BlockCtx; reference: PageResultReference }) {
  const t = useT()
  if (ctx.sessionId) return <DeferredResult sessionId={ctx.sessionId} reference={reference} />
  return (
    <>
      {reference.preview && <pre className={s.deferredPreview}>{reference.preview}</pre>}
      <p className={s.empty}>{t('chat.tool.resultDeferred', { size: formatBytes(reference.bytes) })}</p>
    </>
  )
}

function DeferredResult({
  sessionId,
  reference,
}: {
  sessionId: string
  reference: PageResultReference
}) {
  const t = useT()
  const key = pageResultKey(reference)
  const state = useChatSourceOf(sessionId, (st) => st.toolResults[key])

  useEffect(() => {
    fetchChatToolResult(reference, sessionId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, key])

  return (
    <>
      {reference.preview && <pre className={s.deferredPreview}>{reference.preview}</pre>}
      <p className={s.empty}>
        {state === 'failed'
          ? t('chat.tool.resultFailed')
          : t(state === 'loading' ? 'chat.tool.resultLoading' : 'chat.tool.resultDeferred', {
            size: formatBytes(reference.bytes),
          })}
      </p>
    </>
  )
}

function LiveOutput({ text, className = s.liveOutput }: { text: string; className?: string }) {
  const ref = useRef<HTMLPreElement | null>(null)
  const wasAtBottom = useRef(true)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    if (wasAtBottom.current) el.scrollTop = el.scrollHeight
  }, [text])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => {
      wasAtBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 2
    }
    measure()
    el.addEventListener('scroll', measure, { passive: true })
    return () => el.removeEventListener('scroll', measure)
  }, [])

  return (
    <pre className={className} ref={ref} data-tool-live-output="true">
      {text}
    </pre>
  )
}

function argumentRows(call: ProjectedToolCall): [string, string][] {
  const args = call.arguments as Record<string, unknown> | undefined
  if (!args) return []
  return Object.entries(args).map(([name, value]) => [name, stringifyArgument(value)])
}

function stringifyArgument(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value) ?? String(value)
  } catch (thrown) {
    return String(thrown)
  }
}
