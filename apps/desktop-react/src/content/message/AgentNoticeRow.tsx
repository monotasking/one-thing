import { memo, type ReactNode } from 'react'
import { resolveIcon } from '../../components/icons'
import { useT } from '../../i18n'
import { useQuery } from '../../data/kernel'
import { acpAgentsQuery } from '../../data/acp-agents-source'
import type { AgentNotice } from '../../data/agent-notices-source'
import type { LedgerNotice } from '../../data/chat-view-types'
import { ButtonBase } from '../../ui/ButtonBase'
import s from './AgentNoticeRow.module.css'

const BellIcon = resolveIcon('Bell')

/**
 * **会话里的一行系统行**,两个来源共用这一种行(数据与判词各在各的数据层):
 *  · agent 发来的一句提醒(ACP A2-c,`data/agent-notices-source.ts`)—— `AgentNoticeLine`;
 *  · 别的会话推到这条会话账本里的通知(新后端的 `notice/posted`,S4-b 笔 6b,`data/next/folded-view.ts`)——
 *    `LedgerNoticeLine`,点一下去来源会话。
 * 外面那一层(`ChatStream`)把它插在消息之间,给它行的壳(`.row .rowLate`:事后出现的行软着陆);这里只画那一句话。
 *
 * 一行三格:图标(级别色只上它)· 「谁 · 哪一种事」· (标题)+ 原话。它**不带 `data-message-id`**(不是消息,
 * 不进 TOC / 定位),报的是 `data-agent-notice`。
 *
 * ── ① 生命周期 ── 挂载 = 这一条到了(或打开会话时它已在表里);不随消息流重挂(key 是那一条的 id);卸载 = 会话关掉 /
 * 壳重开。无模块级副作用。
 * ── ② UI 生命状态 ── 只有 ready 一态:到了才有这一行。ACP 那一种名册没拉过时 agent 名退成 id;账本那一种来源会话
 * 没留标题时说「另一条会话」。超量:原话很长时换行铺开不截。
 * ── ③ UI 交互状态 ── ACP 那一种是纯陈述,无可点件。账本那一种来源是别的会话时整行是一个结构性交互件
 * (`ButtonBase`):rest / hover(字色提一档)/ focus(全局环)/ active;按下 = 进那条会话(`expose/store` 的
 * `enterSession`,进会话的唯一编排点)。没有 pending —— 进会话是当拍的事。来源就是这条会话自己时不可点。
 */
export const AgentNoticeLine = memo(function AgentNoticeLine({ notice }: { notice: AgentNotice }) {
  const t = useT()
  // 名册是一格共享读数(模型抽屉 / 设置页也读它);这里只读不拉 —— 一行提醒不值得为
  // 一个名字发一次往返,没拉过就念 id。
  const roster = useQuery(acpAgentsQuery)
  const row = roster.data?.find((state) => state.config.id === notice.agentId)
  const agent = row?.config.name || row?.agentInfo?.name || notice.agentId
  return (
    <NoticeLine level={notice.level} who={t('chat.agentNotice.label', { agent })} title={notice.title} message={notice.message} />
  )
})

/** 别的会话推来的一条通知(S4-b 笔 6b)。字由数据层排好(`LedgerNotice`),这里只摆、只接那一下点。 */
export const LedgerNoticeLine = memo(function LedgerNoticeLine({ notice }: { notice: LedgerNotice }) {
  const target = notice.openSessionId
  return (
    <NoticeLine
      level={notice.level}
      who={notice.who}
      message={notice.message}
      onOpen={target === undefined ? undefined : () => openNoticeSource(target)}
    />
  )
})

/**
 * 进来源会话。走进会话的唯一编排点(`expose/store` 的 `enterSession`:开着就切过去,没开就按打开方式那档进)。
 * 按需 import:`expose/store` 拖着拼贴台与舞台两台 store,消息流这一层不该在模块图上直接连到它们。
 */
function openNoticeSource(sessionId: string): void {
  void import('../../expose/store').then(({ useExposeStore }) => useExposeStore.getState().enterSession(sessionId))
}

function NoticeLine({ level, who, title, message, onOpen }: {
  level: string
  who: string
  title?: string
  message: string
  onOpen?: () => void
}) {
  const body: ReactNode = (
    <>
      <BellIcon className={s.icon} strokeWidth={1.75} aria-hidden="true" />
      <span className={s.who}>{who}</span>
      {title && <span className={s.who}>{title}</span>}
      <span className={s.message}>{message}</span>
    </>
  )
  if (onOpen === undefined) {
    return (
      <p className={s.line} data-level={level} role="note">
        {body}
      </p>
    )
  }
  return (
    <ButtonBase className={`${s.line} ${s.open}`} data-level={level} data-notice-open="" onClick={onOpen}>
      {body}
    </ButtonBase>
  )
}
