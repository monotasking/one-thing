import { memo, useMemo } from 'react'
import { ChevronRight, GitBranch } from '../../components/icons'
import type { ToolCardFaceProps } from '../../content/tools/card-faces'
import { isLiveStep } from '../../content/tools/card'
import { threadMentionOf, type ThreadMention } from '../../content/tools/presenters/threads'
import { PermissionSlot } from '../../content/permission/PermissionSlot'
import { ToolCard } from '../../content/tools/ToolCard'
import skin from '../../content/tools/ToolCard.module.css'
import type { ToolStepModel } from '../../content/model/segments'
import { sessionSidebar, type SidebarThreadRow } from '../../data/sessions-sidebar'
import { useT, type TFn } from '../../i18n'
import { ButtonBase } from '../../ui/ButtonBase'
import { threadLabel, threadLineOf } from '../project-board-model'
import { focusProjectDrawer, useProjectDrawer, useProjectDrawerStore } from '../project-drawer'
import { durationText, statusWord, ThreadMark, untitledThread, useMinuteClock, useSidebar, useSidebarStarted } from './ProjectView'
import s from './ThreadToolCard.module.css'

/**
 * **主聊天里「开了线程」那张卡**(10-25 方案一「开线程的展示」:主聊天里一张工具卡,样子照 `ToolCard` 的多行形 ——
 * 头一行「开了线程」,下面一个线程一行:状态图标、T 号、标题、状态 · 时长、›;进行中的图标照工具卡忙碌时的呼吸节奏;
 * 正在抽屉里看的那一行带选中底;点一行 = 抽屉翻到那个线程,没开就先展开)。
 *
 * 它是线程那一族调用的**卡面**(呈现器自述 `face: 'threads'`,`content/tools/presenters/threads.ts`;卡面表与判词在
 * `content/tools/card-faces.ts`),由 `project-asides.tsx` 登记一行。工具卡的骨架一个字没改:皮肤读的是同一份
 * `ToolCard.module.css`(卡、行、头、图标位、忙碌时的呼吸),审批照旧是每一步一格 `PermissionSlot`。
 *
 * ── 三张状态表 ──────────────────────────────────────────────────────────
 *  ① 生命周期:随那一段工具卡挂载(段 key 稳定,调用一步一步到时同一张卡就地长行,不重挂)。行的 key 是线程 id
 *     (认不出线程的那一步用调用 id),状态一变只换那一行的字。新会话列表不在场(旧后端)或这里没有会话
 *     (查看器里回放一份 markdown)时整张退回 `ToolCard`。数据层没起就叫它起(幂等)。
 *  ② UI 生命状态:调用还在跑、还认不出是哪个线程 → 那一行写标题 +「正在开…」、图标呼吸;认出来了 → 线程此刻的
 *     状态(看板那一份,随 `threads.status` 信号就地变);调用失败、一个线程都没开出来 → 那一行写「没开成」,不可点;
 *     看板那一行还没到 → 先用调用里认出的短号与标题。超量:一张卡一个调用串,行数就是这一串开 / 发的线程数。
 *  ③ UI 交互状态:行 rest / hover / focus(全局环)/ 选中(正在抽屉里看的那个,`aria-current`)/ 进行中(图标呼吸);
 *     不可点的那一行 `aria-disabled` 且出 Tab 序(工具卡的同一手)。头一行不是控件。
 */

/** 卡上的一行:一个线程(认得出时)或一次还认不出线程的调用。 */
interface CardThread {
  readonly key: string
  readonly threadId: string | null
  readonly row: SidebarThreadRow | undefined
  readonly ordinal: number | null
  readonly title: string | null
  /** 调用这一步此刻的样子(认不出线程时这一行靠它说话)。 */
  readonly step: ToolStepModel
}

/** 一次调用说的线程 → 看板上那一行(按 id,再按短号)。 */
function rowOf(mention: ThreadMention, rows: ReadonlyMap<string, SidebarThreadRow> | undefined): SidebarThreadRow | undefined {
  if (!rows) return undefined
  if (mention.id) {
    const hit = rows.get(mention.id)
    if (hit) return hit
  }
  if (mention.ordinal !== null) {
    for (const row of rows.values()) if (row.ordinal === mention.ordinal) return row
  }
  return undefined
}

/** 这张卡上的线程,按调用先后、一个线程一行。 */
export function cardThreadsOf(
  steps: readonly ToolStepModel[],
  rows: ReadonlyMap<string, SidebarThreadRow> | undefined,
): CardThread[] {
  const out: CardThread[] = []
  const seen = new Set<string>()
  for (const step of steps) {
    const mention = threadMentionOf(step.call)
    if (!mention) continue
    const row = rowOf(mention, rows)
    const threadId = row?.id ?? mention.id
    const key = threadId ?? `call:${step.row.callId}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ key, threadId, row, ordinal: row?.ordinal ?? mention.ordinal, title: row?.title ?? mention.title, step })
  }
  return out
}

export const ThreadToolCard = memo(function ThreadToolCard({ card, ctx }: ToolCardFaceProps) {
  if (sessionSidebar() === undefined || ctx.sessionId === undefined) return <ToolCard card={card} ctx={ctx} />
  return <ThreadCardBody card={card} ctx={ctx} projectId={ctx.sessionId} />
})

function ThreadCardBody({ card, projectId }: ToolCardFaceProps & { projectId: string }) {
  const t = useT()
  useSidebarStarted()
  const rows = useSidebar((st) => st.threads.get(projectId))
  const view = useProjectDrawer(projectId)
  const threads = useMemo(() => cardThreadsOf(card.steps, rows), [card.steps, rows])
  const now = useMinuteClock(threads.some((one) => one.row?.status === 'blocked'))
  const opened = card.steps.some((step) => threadMentionOf(step.call)?.kind === 'open')
  const live = card.steps.some(isLiveStep)
  const open = (threadId: string) => {
    useProjectDrawerStore.getState().showThread(projectId, threadId)
    focusProjectDrawer(projectId, 'auto')
  }
  return (
    <div className={skin.toolCard} data-tool-card="true" data-multi="" data-prose="object" data-testid="thread-tool-card">
      <div className={`${skin.row} ${skin.head}`} data-tool-tone={live ? 'busy' : 'ok'} data-testid="thread-tool-card-head">
        <GitBranch className={skin.toolIcon} strokeWidth={1.75} aria-hidden="true" />
        <span className={skin.headText}>{t(opened ? 'chat.tool.threads.opened' : 'chat.tool.threads.sent')}</span>
      </div>
      <div className={skin.list}>
        {threads.map((one) => (
          <ThreadCardRow
            key={one.key}
            one={one}
            now={now}
            t={t}
            selected={view.open && one.threadId !== null && view.thread === one.threadId}
            onOpen={open}
          />
        ))}
      </div>
      {card.steps.map((step) => (
        <PermissionSlot key={step.row.callId} sessionId={projectId} toolCallId={step.row.callId} />
      ))}
    </div>
  )
}

/** 卡上一行的状态字(「卡住 · 15 分钟」「进行中」「完成」;认不出线程时说这一步此刻的样子)。 */
function rowText(one: CardThread, now: number, t: TFn): string {
  if (one.row) {
    const line = threadLineOf(one.row, now)
    const word = statusWord(one.row.status, t)
    return line.duration ? `${word} · ${durationText(line.duration, t)}` : word
  }
  if (isLiveStep(one.step)) return t('chat.tool.threads.opening')
  if (one.step.call.status === 'completed') return t('projectView.loading')
  return t('chat.tool.threads.failed')
}

function ThreadCardRow({
  one,
  now,
  t,
  selected,
  onOpen,
}: {
  one: CardThread
  now: number
  t: TFn
  selected: boolean
  onOpen: (threadId: string) => void
}) {
  const threadId = one.threadId
  const live = one.row ? one.row.status === 'running' : isLiveStep(one.step)
  return (
    <ButtonBase
      className={`${skin.row} ${s.row}`}
      data-child=""
      data-tool-tone={live ? 'busy' : undefined}
      data-testid={`thread-tool-row-${threadId ?? one.step.row.callId}`}
      data-status={one.row?.status}
      aria-current={selected || undefined}
      aria-disabled={threadId === null || undefined}
      tabIndex={threadId === null ? -1 : undefined}
      onClick={threadId === null ? undefined : () => onOpen(threadId)}
    >
      {one.row ? (
        <ThreadMark status={one.row.status} t={t} className={`${skin.toolIcon} ${s.mark}`} />
      ) : (
        <GitBranch className={skin.toolIcon} strokeWidth={1.75} aria-hidden="true" />
      )}
      {one.ordinal !== null && <span className={s.ordinal}>{threadLabel(one.ordinal)}</span>}
      <span className={s.title}>{one.title ?? untitledThread(t)}</span>
      <span className={skin.toolRight}>
        <span className={s.status} data-testid={`thread-tool-status-${threadId ?? one.step.row.callId}`}>
          {rowText(one, now, t)}
        </span>
        {threadId !== null && <ChevronRight className={s.chev} strokeWidth={2} aria-hidden="true" />}
      </span>
    </ButtonBase>
  )
}
