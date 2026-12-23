import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, CircleAlert, Plus } from '../components/icons'
import { useAsyncPending, useQuery } from '../data/kernel'
import { taskEnded, type TaskCard, type TasksBackend } from '../data/tasks-backend'
import { tasksBackend } from '../data/tasks-source'
import { focusElement } from '../focus/target'
import { useT, type TFn } from '../i18n'
import { useBackendHas } from '../platform/backend-capabilities'
import { AsyncButton } from '../ui/AsyncButton'
import { Button } from '../ui/Button'
import { useConfirm } from '../ui/Dialog'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '../ui/Item'
import { Menu, MenuItem } from '../ui/Menu'
import { StatusDot } from '../ui/StatusDot'
import { useCurrentSpaceId } from '../workspace/current'
import { TaskDetailView } from './TaskDetailView'
import { TimersSection } from './TimersSection'
import { TASK_KINDS, type TaskKindSpec } from './task-kinds'
import { statusKey, statusTone, titleOf } from './task-words'
import { showTasksScreen, useTasksView } from './tasks-view'
import { useTimeOf } from './use-time-of'
import s from './TasksPanel.module.css'
import { Empty, EmptyHeader, EmptyTitle } from '../ui/Empty'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '../ui/Alert'

/**
 * **任务面**(10-26;Dock 上「任务」那块瓦的内容,`stage/items.ts` 那一行 `nextOnly`)。数据层:任务 `data/tasks-backend.ts`、
 * 定时器 `data/timers-backend.ts`;认得的几种任务 `task-kinds.ts`(今天一种:翻译审校)。
 *
 * 三屏(`tasks-view.ts`,别处能把它翻到某个任务上):
 *  · **列表**:当前工作区的任务分三节 ——「等你确认」(放最上面,每一行就地「确认」「拒绝」)、「进行中」、「已结束」;下面一节「定时」
 *    (每条下次几点到、有没有问题、「管理定时」去设置里改)。头上「新建」列出能从界面起的几种任务。
 *  · **详情**:见 `TaskDetailView.tsx`(状态、暂停 / 继续 / 取消、「等你确认」那一块、结果、步骤、过程)。
 *  · **新建**:那一种任务自己的表(`task-kinds.ts` 的 `Starter`),起了就翻到它的详情。
 *
 * ── 三张状态表 ────────────────────────────────────────────────────────────
 * 生命周期:一块普通的瓦(舞台 / 浮窗 / 架子三种落点长得一样,面自己滚);读数的寿命归数据层(一个工作区一格),来回开关不重拉;
 * 全局流里任务又记了一条就后台对账,不清屏。换工作区 = 换一把键(列表跟着换)。进详情焦点落在「‹ 任务」上,回列表落回那一行。
 * UI 生命状态:列表 —— 首载一句「正在读取」;读不到一行原话与「重试」(有旧行时并陈);一个任务都没有一句「还没有任务」;超量
 * (上百个任务)纵向长表,标题单行截断;「已结束」一节只列最近的(后端一页 100 条)。
 * UI 交互状态:行 rest / hover / focus / active;「确认」AsyncButton 按任务忙;「拒绝」先问一句再取消;「新建」是一张菜单。
 */
export function TasksPanel() {
  const backend = tasksBackend()
  const screen = useTasksView((st) => st.screen)
  if (!backend) return null
  return (
    <div className={s.panel} data-testid="tasks-panel">
      {screen.kind === 'detail' ? (
        <TaskDetailView backend={backend} jobId={screen.jobId} onBack={() => showTasksScreen({ kind: 'list' })} />
      ) : screen.kind === 'start' ? (
        <StartScreen kind={screen.taskKind} />
      ) : (
        <ListScreen backend={backend} />
      )}
    </div>
  )
}

/** 能从界面新建的那几种(连着的后端挂着它要的契约)。 */
function useStarters(): TaskKindSpec[] {
  const has = useBackendHas()
  return useMemo(() => TASK_KINDS.filter((kind) => kind.Starter && has(kind.requires)), [has])
}

function ListScreen({ backend }: { backend: TasksBackend }) {
  const t = useT()
  const spaceId = useCurrentSpaceId()
  const query = backend.list(spaceId)
  const { data, error, phase, inflight } = useQuery(query)
  const starters = useStarters()
  const cameFrom = useTasksView((st) => st.cameFrom)
  const rows = useRef(new Map<string, HTMLButtonElement>())
  const [menuOpen, setMenuOpen] = useState(false)
  const newButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    void query.ensure()
  }, [query])
  const refocused = useRef(false)
  useEffect(() => {
    if (refocused.current || !cameFrom || !data) return
    refocused.current = true
    focusElement(rows.current.get(cameFrom))
  }, [data, cameFrom])

  const groups = useMemo(() => {
    const cards = data ?? []
    return {
      waiting: cards.filter((card) => card.status === 'waiting' && card.waitingFor === 'confirm'),
      active: cards.filter((card) => !taskEnded(card.status) && !(card.status === 'waiting' && card.waitingFor === 'confirm')),
      ended: cards.filter((card) => taskEnded(card.status)),
    }
  }, [data])
  const rowRef = (id: string) => (node: HTMLButtonElement | null) => {
    if (node) rows.current.set(id, node)
    else rows.current.delete(id)
  }

  return (
    <>
      <div className={s.head}>
        <h2 className="visually-hidden">{t('item.tasks')}</h2>
        <span className={s.spacer} />
        {starters.length > 0 ? (
          <Button variant="secondary"
            ref={newButton}
            data-testid="tasks-new"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <Plus className={s.buttonIcon} strokeWidth={1.75} aria-hidden="true" />
            {t('tasks.new')}
          </Button>
        ) : null}
        {menuOpen ? (
          <Menu
            x={newButton.current?.getBoundingClientRect().left ?? 0}
            y={newButton.current?.getBoundingClientRect().bottom ?? 0}
            anchor={() => newButton.current?.getBoundingClientRect() ?? null}
            anchorPlace="below-end"
            owner={newButton}
            onClose={() => setMenuOpen(false)}
            label={t('tasks.new')}
          >
            {starters.map((kind) => (
              <MenuItem
                key={kind.kind}
                testId={`tasks-new-${kind.kind}`}
                onClick={() => {
                  setMenuOpen(false)
                  showTasksScreen({ kind: 'start', taskKind: kind.kind })
                }}
              >
                {t(kind.titleKey)}
              </MenuItem>
            ))}
          </Menu>
        ) : null}
      </div>
      <div className={s.body}>
        {phase === 'initial' && !error && !data ? <p className={s.none} role="status">{t('tasks.loading')}</p> : null}
        {error ? (
          <Alert variant="destructive">
            <CircleAlert aria-hidden="true" />
            <AlertTitle>{t('tasks.loadFailed')}</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
            <AlertAction>
              <Button size="xs" disabled={inflight} onClick={() => void query.refetch()}>{t('tasks.retry')}</Button>
            </AlertAction>
          </Alert>
        ) : null}
        {data && data.length === 0 ? (
          <Empty data-testid="tasks-empty">
            <EmptyHeader>
              <EmptyTitle>{t('tasks.empty')}</EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : null}
        <TaskGroup titleKey="tasks.sectionWaiting" cards={groups.waiting} backend={backend} rowRef={rowRef} t={t} emphasis />
        <TaskGroup titleKey="tasks.sectionActive" cards={groups.active} backend={backend} rowRef={rowRef} t={t} />
        <TaskGroup titleKey="tasks.sectionEnded" cards={groups.ended} backend={backend} rowRef={rowRef} t={t} />
        <TimersSection spaceId={spaceId} />
      </div>
    </>
  )
}

function TaskGroup({
  titleKey,
  cards,
  backend,
  rowRef,
  t,
  emphasis = false,
}: {
  titleKey: 'tasks.sectionWaiting' | 'tasks.sectionActive' | 'tasks.sectionEnded'
  cards: readonly TaskCard[]
  backend: TasksBackend
  rowRef: (id: string) => (node: HTMLButtonElement | null) => void
  t: TFn
  emphasis?: boolean
}) {
  if (cards.length === 0) return null
  return (
    <section className={emphasis ? `${s.group} ${s.groupEmphasis}` : s.group} data-testid={`tasks-group-${titleKey.slice('tasks.section'.length).toLowerCase()}`}>
      <h3 className={s.groupLabel}>{t(titleKey)}</h3>
      <ItemGroup>
        {cards.map((card) => (
          <TaskRow key={card.id} card={card} backend={backend} buttonRef={rowRef(card.id)} t={t} />
        ))}
      </ItemGroup>
    </section>
  )
}

function TaskRow({ card, backend, buttonRef, t }: { card: TaskCard; backend: TasksBackend; buttonRef: (node: HTMLButtonElement | null) => void; t: TFn }) {
  const timeOf = useTimeOf()
  const confirmAsk = useConfirm()
  const cancelling = useAsyncPending(backend.cancel, card.id)
  const title = titleOf(t, card)
  const needsYou = card.status === 'waiting' && card.waitingFor === 'confirm'
  return (
    <Item
      variant="outline"
      size="sm"
      data-testid="task-row"
      data-task-id={card.id}
      data-task-status={card.status}
      data-task-waiting={card.waitingFor ?? undefined}
      onClick={() => showTasksScreen({ kind: 'detail', jobId: card.id })}
      label={t('tasks.openOf', { title })}
      buttonRef={buttonRef}
      buttonTestId="task-open"
    >
      <ItemMedia variant="icon">
        <StatusDot tone={statusTone(card)} size="sm" />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>{title}</ItemTitle>
        <ItemDescription>
          {t(statusKey(card))}
          {card.updatedAt !== null ? ` · ${timeOf(card.updatedAt)}` : ''}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        {needsYou ? (
          <>
            <Button
              disabled={cancelling}
              data-testid="task-reject"
              onClick={async () => {
                if (await confirmAsk({ title: t('tasks.rejectTitle', { title }), description: t('tasks.rejectBody'), confirmLabel: t('tasks.reject') })) void backend.cancel.run(card.id)
              }}
            >
              {t('tasks.reject')}
            </Button>
            <AsyncButton variant="primary" action={backend.confirm} pendingKey={card.id} pendingLabel={t('tasks.confirming')} data-testid="task-confirm" onClick={() => void backend.confirm.run({ jobId: card.id })}>
              {t('tasks.confirm')}
            </AsyncButton>
          </>
        ) : null}
        <ChevronRight className={s.chevron} strokeWidth={1.75} aria-hidden="true" />
      </ItemActions>
    </Item>
  )
}

function StartScreen({ kind }: { kind: string }) {
  const t = useT()
  const spaceId = useCurrentSpaceId()
  const spec = TASK_KINDS.find((one) => one.kind === kind)
  const back = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    focusElement(back.current)
  }, [])
  const Starter = spec?.Starter
  return (
    <>
      <div className={s.head}>
        <Button variant="ghost" ref={back} data-testid="tasks-back" onClick={() => showTasksScreen({ kind: 'list' })}>
          <ChevronLeft className={s.buttonIcon} strokeWidth={1.75} aria-hidden="true" />
          {t('item.tasks')}
        </Button>
      </div>
      <div className={s.body}>
        <div className={s.screen}>
          {spec ? <h3 className={s.screenTitle}>{t(spec.titleKey)}</h3> : null}
          {Starter ? (
            <Starter spaceId={spaceId} onStarted={(jobId) => showTasksScreen({ kind: 'detail', jobId })} onCancel={() => showTasksScreen({ kind: 'list' })} />
          ) : null}
        </div>
      </div>
    </>
  )
}
