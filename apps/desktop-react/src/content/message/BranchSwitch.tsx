import { memo } from 'react'
import { ChevronLeft, ChevronRight } from '../../components/icons'
import { useChatSourceOf } from '../../data/chat-source'
import type { ProjectedBranches } from '../../data/chat-view-types'
import { useT } from '../../i18n'
import { IconButton } from '../../ui/IconButton'
import s from './BranchSwitch.module.css'

/**
 * **分了叉的那条用户消息下的「‹ 2 / 3 ›」**(新后端的重试会开分支;S4-b 笔 7,U54 ①)。
 *
 * 只画在分叉的那条用户消息下(数据层只在那里挂 `branches`,判词在 `data/next/folded-view.ts` 的「分支」);
 * 两颗钮切到前一条 / 后一条分支,中间一句读数说此刻看的是第几条、一共几条。切的落点是那台机器的 `showBranch`:
 * 点下去的那一帧它就换掉屏上那条分支(第 5 轴「点击当帧有可见变化」),本机记住。旧后端没有分支,这一行永远不画。
 *
 * ── ① 生命周期 ── 挂载 = 这条消息分了叉(重试回来、或打开会话时就有);跟着那条用户消息那一行走,切分支时那条消息
 * 在两条分支上都在,所以它不重挂(焦点留在按下的那颗钮上)。无模块级副作用、无计时器。
 * ── ② UI 生命状态 ── 只有 ready 一态。超量:分支再多读数也只是「n / 总数」两个数,行宽不变。
 * ── ③ UI 交互状态 ── 两颗 `ui/IconButton`(rest / hover / focus / active 归件);到头的那一颗 disabled(不绕回);
 * 机器交不出 `showBranch` 时两颗都 disabled。没有 pending —— 切分支是当拍的事。
 */
export const BranchSwitch = memo(function BranchSwitch({
  sessionId,
  branches,
}: {
  sessionId: string
  branches: ProjectedBranches
}) {
  const t = useT()
  const show = useChatSourceOf(sessionId, (st) => st.showBranch)
  const count = branches.ids.length
  const at = branches.index
  const go = (index: number) => {
    const target = branches.ids[index]
    if (target !== undefined) show?.(target)
  }
  return (
    <div
      className={s.switch}
      role="group"
      aria-label={t('chat.branch.label', { n: at + 1, total: count })}
      data-branch-switch={`${at + 1}/${count}`}
    >
      <IconButton
        size="xs"
        icon={ChevronLeft}
        label={t('chat.branch.prev')}
        disabled={!show || at <= 0}
        data-branch-step="prev"
        onClick={() => go(at - 1)}
      />
      <span className={s.reading}>{`${at + 1} / ${count}`}</span>
      <IconButton
        size="xs"
        icon={ChevronRight}
        label={t('chat.branch.next')}
        disabled={!show || at >= count - 1}
        data-branch-step="next"
        onClick={() => go(at + 1)}
      />
    </div>
  )
})
