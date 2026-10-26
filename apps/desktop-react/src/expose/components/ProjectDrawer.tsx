import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { ChevronLeft, PanelRight, X } from '../../components/icons'
import { ErrorBoundary } from '../../components/ErrorBoundary'
import { LAND_MS, SETTLE_MS } from '../../components/motion'
import { PermissionPill } from '../../composer/components/PermissionPill'
import { ChatStream } from '../../content/ChatStream'
import { sendChatMessage } from '../../data/chat-source'
import { createMutation } from '../../data/kernel'
import { projectThreads } from '../../data/project-threads'
import type { SidebarThreadRow } from '../../data/sessions-sidebar'
import { FocusScope } from '../../focus/FocusScope'
import { t as translate, useT, type TFn } from '../../i18n'
import { notify } from '../../services/notify'
import { AsyncButton } from '../../ui/AsyncButton'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { Input } from '../../ui/Input'
import { StatusDot } from '../../ui/StatusDot'
import { Tooltip } from '../../ui/Tooltip'
import { threadLabel, threadLineOf } from '../project-board-model'
import {
  escapeProjectDrawer,
  focusProjectDrawer,
  projectDrawerFocusIntent,
  useProjectDrawer,
  useProjectDrawerStore,
} from '../project-drawer'
import { sidebarErrorText } from '../sidebar-errors'
import { projectLight, statusesOf } from '../sidebar-model'
import { BoardList, statusText, ThreadMark, untitledThread, useMinuteClock, useSidebar, useSidebarStarted } from './ProjectView'
import s from './ProjectDrawer.module.css'

/**
 * **项目会话右边那条能收没的抽屉**(10-25 方案一 · 侧抽屉;比稿 `apps/desktop-react/docs/ui-proposals-2026-10-25.md`
 * 方案一,样例页 `ui-proposals-2026-10-25.html` 切到「一」;线程状态的来历 `docs/design/rewrite-2026-10/project.md` §2)。
 *
 * 骨架 `侧栏 | 主聊天 | 抽屉 0 ↔ 360`。抽屉是一个两页的小导航:第一页看板,点一个线程整页向左翻到那个线程(150ms),
 * 「‹」翻回来。主聊天**永远在原地**:抽屉是会话叶外框(`content/session-asides.tsx`)里聊天区的兄弟,开合翻页只改它
 * 自己;点线程不再进线程那一格叶。登记在 `project-asides.tsx`(`place: 'side'` + 顶带右端的开关 `Toggle`),会话叶只读表。
 * 交出两件:`ProjectDrawer`(抽屉本身)与 `ProjectDrawerToggle`(顶带右端那枚开关,有线程要处理时右上角一颗点)。
 *
 * ── ① 生命周期 ─────────────────────────────────────────────────────────────
 *  · 挂载:会话叶外框在场(新后端)且这条会话是项目时,外框挂上这只抽屉;中央区 / 分屏 / 架子 / 浮窗里的会话叶同一件,
 *    抽屉跟着会话叶走,换宿主不重挂(外框不变)。换会话 = 会话叶那一格重挂,它跟着。
 *  · 开 / 收不挂卸外壳:外壳(`<aside>`,宽 0 ↔ 360 的那一格)一直在;**身子**(两页)只在开着、以及收起之后那一段
 *    收的动画(`--dur-land` 的 JS 镜像 `LAND_MS`)里挂着,收完卸掉 —— 线程页里那片聊天流不该在看不见的时候还订着一台机器。
 *  · 翻页:看板页一直挂着;线程页在翻到某个线程时挂上,翻回看板之后留一段翻页动画(`SETTLE_MS`)再卸。换一个线程 =
 *    线程页按线程 id 重挂(那片聊天流本来就是另一条会话)。
 *  · 线程页中间是线程自己的过程:**同一只 `ChatStream`**,它自己经 `chat-source` 登记表给那条线程会话取一台机器
 *    (挂上时租、卸下时还,停靠池里留着,再翻回来不重载);不写第二个渲染器。
 *  · 两种形:会话叶 ≥ `--project-drawer-overlay-below`(892)时**挤**(抽屉占 360,主聊天让出这么宽、正文列重新居中);
 *    更窄时**盖**(抽屉绝对定位压在主聊天右边、带 `--sh-3` 的影子,主聊天一个像素都不让)。判据是会话叶自己的宽
 *    (`@container session-aside`),形一换只换样式,DOM 不动。
 *  · 记账:开没开、停在哪一页按会话记在本机(`expose/project-drawer.ts`);没记过的会话按「开着、停在看板」算。
 *  · 模块级的只有「标为完成 / 重新打开」那一发 mutation(在飞的账),配了 HMR dispose;落点意图那一格在
 *    `project-drawer.ts`,它自己也配了。
 *
 * ── ② UI 生命状态 ──────────────────────────────────────────────────────────
 *  · 收着:宽 0、零边框、整格 `inert`、身子不在(收的动画放完之后)。
 *  · 看板页:看板还没拉到(「正在读看板…」)/ 没有线程(一句提示)/ 有线程(`BoardList`)。超量:那一页自己滚。
 *  · 线程页:头「‹ T3 标题 ×」(看板那一行还没到时短号空着、标题取卡片的;都没有写占位);中间那片聊天流自己说
 *    载入中 / 空 / 错(`ChatStream` 的空态);底下是**状态块**:卡住 = 状态 + 原因 +「回复」「标为完成」,完成 = 摘要 +
 *    「重新打开」,失败 = 报错(重试在那片流里那一轮的收场上),等同意 = **就是流里那张权限卡**(同一只 `PermissionCard`、
 *    同一个应答口,画在那一轮的末尾),状态块不再画第二张;进行中 / 空闲没有状态块。最底下一只「回复 T3…」。
 *    线程不在了(被删了):翻回看板那一页。超量:中间那片流自己滚,状态块与回复框不跟着滚。
 *  · 盖住形(窄会话叶):以上各态同形,只是整块压在主聊天右边,带影子。
 *
 * ── ③ UI 交互状态 ──────────────────────────────────────────────────────────
 *  · 开关(顶带右端):rest / hover / focus(全局环)/ 开着(`aria-pressed`,强调色)/ 有线程要处理(右上角一颗 6px 的点,
 *    卡住 / 等同意暖黄、只有失败时红 —— 与侧栏项目那一行同一个判据 `projectLight`)。
 *  · 看板行:rest / hover / focus / 要人处理(状态字加重);点一行 = 翻到那个线程。
 *  · 「‹」「×」:`ui/IconButton` 的那几态;「回复」:点了焦点进回复框;「标为完成」「重新打开」:`AsyncButton`,在飞时
 *    换字 + 禁用(按线程分格,一行在飞不禁别的),失败弹一条错误通知(带后端原话),状态由后端的信号说了算(不乐观改)。
 *  · 回复框:rest / focus(文本载体)/ 有字;↵ 发出(输入法组字中的 ↵ 不算),发出去就清空,发不出去(那台机器忙着
 *    收上一句)字留着。右边一颗权限药丸(10-26,`composer/components/PermissionPill`):线程跟着项目,写项目此刻那一档,
 *    `aria-disabled`、点不动,悬停说去项目的主聊天里切;它的几态在它自己的文件头。
 *  · Esc(焦点在抽屉里时):先从线程页翻回看板(焦点落在刚才那一行),再收起抽屉(焦点还给打开它之前那一处)。
 *  · 动效:宽 180ms 减速(`--dur-land` + `--ease-out`),身子同时淡入(`--dur-enter`)并从右边移进 16px;翻页 150ms
 *    (`--dur-settle`);动效档「无」全归零(那几个 token 在 `motion.css` 的档里)。
 */

/** 卡住 / 完成那两颗钮发出去的那一发(按线程分格:一行在飞不禁别的行)。 */
const setThreadStatus = createMutation<{ threadId: string; state: 'completed' | 'reopened' }, void>('threads.setStatus', {
  run: async ({ threadId, state }) => {
    const outcome = await projectThreads()?.setStatus(threadId, state)
    if (!outcome) throw new Error(translate('projectView.unavailable'))
    if (!outcome.ok) throw Object.assign(new Error(outcome.message), { code: outcome.code })
  },
  key: ({ threadId }) => threadId,
  onError: (error) => {
    const code = (error as Error & { code?: string | null }).code ?? null
    notify({
      level: 'error',
      source: 'threads.setStatus',
      title: translate('projectView.setStatusFailed'),
      body: sidebarErrorText({ code, message: error.message }, translate),
      detail: error.message,
    })
  },
})

// 那一发的「在飞」账是这个模块实例的(热更换掉这只模块时清掉,复用它自己那一口 `reset`)。
if (import.meta.hot) import.meta.hot.dispose(() => setThreadStatus.reset())

/** 开着的时候是它;收起之后还留 `ms` 毫秒(收的动画放完)再答 false。 */
function useHeldWhile(on: boolean, ms: number): boolean {
  const [held, setHeld] = useState(on)
  useEffect(() => {
    if (on) {
      setHeld(true)
      return
    }
    const timer = setTimeout(() => setHeld(false), ms)
    return () => clearTimeout(timer)
  }, [on, ms])
  return on || held
}

/** 此刻翻到的那个线程;翻回看板之后还留 `ms` 毫秒(翻页动画放完)。 */
function useHeldThread(thread: string | null, ms: number): string | null {
  const [held, setHeld] = useState(thread)
  useEffect(() => {
    if (thread !== null) {
      setHeld(thread)
      return
    }
    const timer = setTimeout(() => setHeld(null), ms)
    return () => clearTimeout(timer)
  }, [thread, ms])
  return thread ?? held
}

/** 属性选择器里的一个值(线程 id 里不会有引号,保险起见还是转一下)。 */
const quoted = (value: string) => `"${value.replace(/["\\]/g, '\\$&')}"`

export function ProjectDrawer({ sessionId }: { sessionId: string }) {
  const t = useT()
  useSidebarStarted()
  const view = useProjectDrawer(sessionId)
  const rootRef = useRef<HTMLElement | null>(null)
  /*
   * 翻到的那个线程要真的认得出(卡片或看板那一行在):被删掉的线程不画一片空页,当成停在看板。记账那一格不改 ——
   * 它是「人上次停在哪」,不是「那个线程还在不在」。
   */
  const known = useSidebar((st) => (view.thread ? st.cards.has(view.thread) || Boolean(st.threads.get(sessionId)?.has(view.thread)) : false))
  const thread = view.open && view.thread !== null && known ? view.thread : null
  const bodyShown = useHeldWhile(view.open, LAND_MS)
  const pageThread = useHeldThread(thread, SETTLE_MS)
  /*
   * 翻页的动画只在抽屉**本来就开着**时放:收着的时候从主聊天点一个线程,抽屉直接开在那一页上(样例页同一手),
   * 不在展开的同时再滑一页。上一帧开没开记在 ref 里(只读不写状态,不多一次重渲)。
   */
  const wasOpen = useRef(view.open)
  const slide = wasOpen.current && view.open
  useEffect(() => {
    wasOpen.current = view.open
  }, [view.open])

  const openThread = useCallback(
    (threadId: string) => {
      useProjectDrawerStore.getState().showThread(sessionId, threadId)
      focusProjectDrawer(sessionId, 'auto')
    },
    [sessionId],
  )
  const back = useCallback(() => {
    const from = useProjectDrawerStore.getState().bySession[sessionId]?.thread ?? null
    useProjectDrawerStore.getState().showBoard(sessionId)
    if (from) focusProjectDrawer(sessionId, { row: from })
  }, [sessionId])
  const close = useCallback(() => useProjectDrawerStore.getState().close(sessionId), [sessionId])
  const onEscape = useCallback(() => escapeProjectDrawer(sessionId), [sessionId])

  /** 进抽屉时键盘落在哪(意图在 `project-drawer.ts`,这里按此刻的 DOM 找那一格)。 */
  const restingTarget = useCallback((): HTMLElement | null => {
    const root = rootRef.current
    if (!root) return null
    const find = (selector: string) => root.querySelector<HTMLElement>(selector)
    const intent = projectDrawerFocusIntent(sessionId)
    if (intent === 'reply') {
      const reply = find('[data-drawer-page="thread"]:not([inert]) [data-testid="project-drawer-reply"] input')
      if (reply) return reply
    } else if (intent !== 'auto') {
      const row = find(`[data-drawer-page="board"]:not([inert]) [data-testid=${quoted(`project-board-row-${intent.row}`)}]`)
      if (row) return row
    }
    return (
      find('[data-drawer-page="thread"]:not([inert]) [data-testid="project-drawer-back"]')
      ?? find('[data-drawer-page="board"]:not([inert]) [data-testid^="project-board-row-"]')
      ?? find('[data-drawer-page="board"]:not([inert]) [data-testid="project-drawer-close"]')
    )
  }, [sessionId])

  return (
    <FocusScope scope="projectDrawer" owner={sessionId} rootRef={rootRef} inert={!view.open} onEscape={onEscape} restingTarget={restingTarget}>
      {({ scopeProps }) => (
        <aside
          {...scopeProps}
          className={s.drawer}
          data-testid="project-drawer"
          data-open={view.open || undefined}
          aria-label={t('projectView.boardLabel')}
          inert={!view.open}
        >
          <div className={s.inner}>
            {bodyShown && (
              <div className={s.pages} data-page={thread ? 'thread' : 'board'} data-slide={slide || undefined}>
                <section className={`${s.page} ${s.boardPage}`} data-drawer-page="board" inert={thread !== null}>
                  <header className={s.head}>
                    <h2 className={s.headTitle}>{t('projectView.board')}</h2>
                    <IconButton icon={X} size="sm" label={t('projectView.drawerHide')} testId="project-drawer-close" onClick={close} />
                  </header>
                  <BoardList projectId={sessionId} onOpen={openThread} />
                </section>
                {pageThread && (
                  <ThreadPage
                    key={pageThread}
                    projectId={sessionId}
                    threadId={pageThread}
                    current={thread === pageThread}
                    onBack={back}
                    onClose={close}
                  />
                )}
              </div>
            )}
          </div>
        </aside>
      )}
    </FocusScope>
  )
}

/** 线程那一页:头、线程自己的过程、状态块、回复框。 */
function ThreadPage({
  projectId,
  threadId,
  current,
  onBack,
  onClose,
}: {
  projectId: string
  threadId: string
  current: boolean
  onBack: () => void
  onClose: () => void
}) {
  const t = useT()
  const card = useSidebar((st) => st.cards.get(threadId))
  const row = useSidebar((st) => st.threads.get(projectId)?.get(threadId))
  const ordinal = row?.ordinal ?? card?.ordinal ?? null
  const title = row?.title ?? card?.title ?? untitledThread(t)
  const short = ordinal !== null ? threadLabel(ordinal) : null
  const name = short ?? title
  const focusReply = useCallback(() => focusProjectDrawer(projectId, 'reply'), [projectId])
  return (
    <section
      className={`${s.page} ${s.threadPage}`}
      data-drawer-page="thread"
      data-testid="project-drawer-thread"
      data-thread-id={threadId}
      aria-label={t('projectView.threadLabel', { name: short ? `${short} ${title}` : title })}
      inert={!current}
    >
      <header className={s.head}>
        <IconButton icon={ChevronLeft} size="sm" label={t('projectView.backToBoard')} testId="project-drawer-back" onClick={onBack} />
        {short && <span className={s.headOrdinal}>{short}</span>}
        <Tooltip content={title}>
          <h2 className={s.headTitle} data-testid="project-drawer-thread-title" tabIndex={-1}>
            {title}
          </h2>
        </Tooltip>
        <IconButton icon={X} size="sm" label={t('projectView.drawerHide')} testId="project-drawer-close" onClick={onClose} />
      </header>
      <div className={s.stream}>
        <ErrorBoundary where="project-thread">
          <ChatStream sessionId={threadId} />
        </ErrorBoundary>
      </div>
      {row && <ThreadState row={row} t={t} onReply={focusReply} />}
      <ThreadReply threadId={threadId} name={name} />
    </section>
  )
}

/** 状态块(卡住 / 完成 / 失败;等同意就是流里那张权限卡,不画第二张)。 */
function ThreadState({ row, t, onReply }: { row: SidebarThreadRow; t: TFn; onReply: () => void }) {
  const now = useMinuteClock(row.status === 'blocked')
  if (row.status !== 'blocked' && row.status !== 'completed' && row.status !== 'failed') return null
  const line = threadLineOf(row, now)
  // 完成那一块写**整段**摘要(看板那一行只写第一句);卡住 / 失败写原话。
  const body = row.status === 'completed' ? row.summary?.trim() || null : row.reason?.trim() || null
  const writable = projectThreads() !== undefined
  return (
    <section className={s.state} data-testid="project-drawer-state" data-status={row.status}>
      <div className={s.stateHead}>
        <ThreadMark status={row.status} t={t} />
        <span>{statusText(line, t)}</span>
      </div>
      {body && (
        <p className={s.stateBody} data-testid="project-drawer-state-body">
          {body}
        </p>
      )}
      {row.status === 'blocked' && (
        <div className={s.stateActions}>
          <Button size="sm" onClick={onReply} data-testid="project-drawer-reply-focus">
            {t('projectView.reply')}
          </Button>
          {writable && (
            <AsyncButton
              size="sm"
              variant="ghost"
              action={setThreadStatus}
              pendingKey={row.id}
              pendingLabel={t('projectView.marking')}
              onClick={() => void setThreadStatus.run({ threadId: row.id, state: 'completed' })}
              data-testid="project-drawer-done"
            >
              {t('projectView.markDone')}
            </AsyncButton>
          )}
        </div>
      )}
      {row.status === 'completed' && writable && (
        <div className={s.stateActions}>
          <AsyncButton
            size="sm"
            variant="ghost"
            action={setThreadStatus}
            pendingKey={row.id}
            pendingLabel={t('projectView.reopening')}
            onClick={() => void setThreadStatus.run({ threadId: row.id, state: 'reopened' })}
            data-testid="project-drawer-reopen"
          >
            {t('projectView.reopen')}
          </AsyncButton>
        </div>
      )}
    </section>
  )
}

/** 线程页最底下那只回复框(发进线程那条会话;那片聊天流已经替它取好了机器)。 */
function ThreadReply({ threadId, name }: { threadId: string; name: string }) {
  const t = useT()
  const [draft, setDraft] = useState('')
  const send = () => {
    const text = draft.trim()
    if (!text) return
    if (sendChatMessage(text, 0, threadId)) setDraft('')
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    send()
  }
  return (
    <div className={s.reply} data-testid="project-drawer-reply">
      <Input
        className={s.replyField}
        size="md"
        value={draft}
        onValueChange={setDraft}
        onKeyDown={onKeyDown}
        placeholder={t('projectView.replyPlaceholder', { name })}
        aria-label={t('projectView.replyLabel', { name })}
      />
      {/* 权限药丸(10-26):线程没有自己的开关,写的是项目此刻那一档、点不动(悬停说去项目的主聊天里切)。 */}
      <PermissionPill sessionId={threadId} />
    </div>
  )
}

/**
 * 顶带右端那枚开关(会话叶自述的 `accessory` 里画,判词在 `content/session-asides`)。有线程要处理时右上角一颗点,
 * 判据与侧栏项目那一行同一个(`projectLight`)。开的那一下焦点进抽屉(打开什么,焦点进什么)。
 */
export function ProjectDrawerToggle({ sessionId }: { sessionId: string }) {
  const t = useT()
  const view = useProjectDrawer(sessionId)
  const rows = useSidebar((st) => st.threads.get(sessionId))
  const light = useMemo(() => projectLight(statusesOf(rows)), [rows])
  const label = view.open
    ? t('projectView.drawerHide')
    : light
      ? t('projectView.drawerShowAttention')
      : t('projectView.drawerShow')
  const toggle = () => {
    const opening = !view.open
    useProjectDrawerStore.getState().toggle(sessionId)
    if (opening) focusProjectDrawer(sessionId, 'auto')
  }
  return (
    <span className={s.toggle}>
      <IconButton icon={PanelRight} size="sm" label={label} pressed={view.open} testId="project-drawer-toggle" onClick={toggle} />
      {light && (
        <span className={s.toggleDot} data-testid="project-drawer-toggle-dot" data-light={light} aria-hidden="true">
          <StatusDot tone={light === 'failed' ? 'bad' : 'warn'} />
        </span>
      )}
    </span>
  )
}
