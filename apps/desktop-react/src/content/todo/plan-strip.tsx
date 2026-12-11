import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { PLAN_JUST_DONE_MS } from '../../components/motion'
import type { ComposerStrip, StripBarModel } from '../../composer/strip'
import { useQuery } from '../../data/kernel'
import { todoDocumentFamily, todoSessionRef, useTodoLive } from '../../data/todo-source'
import { useT } from '../../i18n'
import { Button } from '../../ui/Button'
import { openFileInCurrentTarget } from '../viewer/open-target'
import { parseUnits } from '../editing/units'
import { newlyDone, summarizePlan } from './plan-model'
import { TodoDocView } from './TodoDocView'
import { todoScrollPorts, useTodoEditorDocument } from './todo-document'
import { useScrollMemory } from '../../ui/scroll-memory'
import s from './PlanStrip.module.css'

function usePlanBar(sessionId: string): StripBarModel | null {
  const t = useT()
  useTodoLive()
  const query = todoDocumentFamily.get(todoSessionRef(sessionId))
  const snapshot = useQuery(query)
  useEffect(() => { void query.ensure() }, [query])

  const view = snapshot.data
  const summary = useMemo(() => (view?.exists ? summarizePlan(view.content) : null), [view])
  const justDone = useJustDone(sessionId, summary?.doneTexts ?? null)

  return useMemo(() => {
    if (!summary || summary.total === 0) return null
    const counts = { done: summary.done, total: summary.total }
    if (summary.next === null) {
      return { indicator: { kind: 'done' }, text: t('todo.plan.allDone', counts), tone: 'muted', label: t('todo.plan.toggle') }
    }
    const progress = { kind: 'progress', value: summary.done / summary.total } as const
    if (justDone) {
      return { indicator: progress, text: t('todo.plan.justDone', { text: justDone }), tone: 'accent', label: t('todo.plan.toggle') }
    }
    return {
      indicator: progress,
      text: t('todo.plan.progress', counts),
      detail: t('todo.plan.next', { text: summary.next }),
      label: t('todo.plan.toggle'),
    }
  }, [summary, justDone, t])
}

function useJustDone(sessionId: string, doneTexts: readonly string[] | null): string | null {
  const [track, setTrack] = useState<{ sessionId: string; texts: readonly string[] | null; text: string | null; stamp: number }>(
    { sessionId, texts: doneTexts, text: null, stamp: 0 },
  )
  const sameSession = track.sessionId === sessionId
  if (!sameSession || (doneTexts !== null && track.texts !== doneTexts)) {
    const text = doneTexts === null ? null : newlyDone(sameSession ? track.texts : null, doneTexts)
    setTrack({
      sessionId,
      texts: doneTexts,
      text: text ?? (sameSession ? track.text : null),
      stamp: text === null ? track.stamp : track.stamp + 1,
    })
  }

  useEffect(() => {
    if (track.stamp === 0) return undefined
    const timer = setTimeout(() => setTrack(now => (now.stamp === track.stamp ? { ...now, text: null } : now)), PLAN_JUST_DONE_MS)
    return () => clearTimeout(timer)
  }, [track.stamp])

  return sameSession ? track.text : null
}

function PlanDrawer({ sessionId }: { sessionId: string }) {
  const { view, document } = useTodoEditorDocument(todoSessionRef(sessionId))
  if (!document) return null
  return <PlanDrawerBody sessionId={sessionId} filePath={view?.filePath} document={document} />
}

function PlanDrawerBody({ sessionId, filePath, document }: {
  sessionId: string
  filePath: string | undefined
  document: NonNullable<ReturnType<typeof useTodoEditorDocument>['document']>
}) {
  const t = useT()
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const ref = todoSessionRef(sessionId)
  const remembered = useRef(todoScrollPorts.read(ref) !== undefined)
  const { onScroll } = useScrollMemory(scrollRef, ref, todoScrollPorts)
  useLayoutEffect(() => {
    if (remembered.current) return
    remembered.current = true
    const scroller = scrollRef.current
    const first = parseUnits(document.lines).find(unit => unit.type === 'task' && !unit.done)
    const row = first && scroller?.querySelector<HTMLElement>(`[data-unit="${first.start}"]`)
    if (!scroller || !row) return
    const rowBox = row.getBoundingClientRect()
    scroller.scrollTop += rowBox.top - scroller.getBoundingClientRect().top - rowBox.height
  }, [document])
  return (
    <div className={s.drawer} aria-label={t('todo.plan.drawerLabel')} role="region">
      <div ref={scrollRef} className={s.doc} onScroll={onScroll}>
        <TodoDocView document={document} density="drawer" owner={`plan:${sessionId}`} />
      </div>
      {filePath && (
        <div className={s.footer}>
          <Button variant="ghost" size="sm" onClick={() => openFileInCurrentTarget(filePath)}>
            {t('todo.openSource')}
          </Button>
        </div>
      )}
    </div>
  )
}

export const planStrip: ComposerStrip = {
  id: 'plan',
  order: 10,
  useBar: usePlanBar,
  Drawer: PlanDrawer,
}
