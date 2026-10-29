import { memo, useMemo } from 'react'
import { ChevronDown } from '../../components/icons'
import { useChatSourceOf } from '../../data/chat-source'
import type { ProjectedCompareEntry, ProjectedCompareRun } from '../../data/chat-view-types'
import { useT } from '../../i18n'
import type { MessageKey } from '../../i18n'
import { ButtonBase } from '../../ui/ButtonBase'
import { Card } from '../../ui/Card'
import { Fold, FoldBody, FoldTrigger } from '../../ui/Fold'
import { StatusDot, type StatusDotTone } from '../../ui/StatusDot'
import { blockKey } from '../assemble/key'
import { BlockView } from '../blocks/BlockView'
import chat from '../ChatStream.module.css'
import { parseMarkdown } from '../markdown/parse'
import s from './CompareCard.module.css'

/**
 * **一次「换几个模型对比」的卡**(10-26;数据是新后端扩展「分叉对比模型」记在账本里的三条,经
 * `data/next/ext-view-model-compare.ts` 挂在那一句上 —— 原来那条与每家那条分支在这一处都是同一句,所以切到哪一家都看得到它)。
 *
 * 头一行说这是一次模型对比、走到哪了;下面每家一行(「服务商/模型」、此刻怎样),点一行就换到那一家的分支看它的回答
 * (与那一句下的「‹ 2 / 3 ›」是同一件事的两个入口,落点都是机器的 `showBranch`),正在看的那一行标出来;对比写出来之后
 * 最下面是「对比结果」,缺省展开,点头那一行收起。
 *
 * ── ① 生命周期 ── 挂载 = 这一句上记过一次对比(起的那一刻账本里就有 `started`);各家开出分支、答完、对比写完都是账本里
 * 又来一条,这一件原地更新,不重挂(键是 jobId)。无订阅以外的副作用。
 * ── ② UI 生命状态 ── 进行中(各家在答)/ 正在写对比(各家答完、对比还没写完)/ 已完成(带对比结果)/ 没有完成 / 已取消。
 * 分支还没开出来的那一家那一行点不了。超量:几家就几行;对比结果与回答一样排、一样长。
 * ── ③ UI 交互状态 ── 每家那一行 rest / hover / focus / disabled(还没有分支);「对比结果」那一行开 / 合。状态色只上点。
 */
const ENTRY_TONE: Readonly<Record<ProjectedCompareEntry['status'], StatusDotTone>> = {
  pending: 'idle',
  streaming: 'info',
  completed: 'ok',
  failed: 'bad',
}

const ENTRY_WORD: Readonly<Record<ProjectedCompareEntry['status'], MessageKey>> = {
  pending: 'chat.compare.entry.pending',
  streaming: 'chat.compare.entry.streaming',
  completed: 'chat.compare.entry.completed',
  failed: 'chat.compare.entry.failed',
}

function runWord(run: ProjectedCompareRun): MessageKey {
  if (run.status === 'completed') return 'chat.compare.status.completed'
  if (run.status === 'failed') return 'chat.compare.status.failed'
  if (run.status === 'cancelled') return 'chat.compare.status.cancelled'
  const answered = run.entries.every((entry) => entry.status === 'completed' || entry.status === 'failed')
  return answered ? 'chat.compare.status.judging' : 'chat.compare.status.running'
}

export const CompareCard = memo(function CompareCard({
  sessionId,
  run,
  currentBranchId,
}: {
  sessionId: string
  run: ProjectedCompareRun
  /** 此刻看的是哪条分支(那一句的「‹ n / m ›」说的那一条);不知道就缺席。 */
  currentBranchId?: string
}) {
  const t = useT()
  const show = useChatSourceOf(sessionId, (state) => state.showBranch)
  const verdict = useMemo(() => (run.verdict ? parseMarkdown(run.verdict) : []), [run.verdict])
  const origin = `${run.jobId}#verdict`
  return (
    <Card role="group" aria-label={t('chat.compare.card')} data-testid="chat-compare-card" data-compare-status={run.status}>
      <div className={s.head}>
        <span className={s.title}>{t('chat.compare.card')}</span>
        <span className={s.state}>{t(runWord(run))}</span>
      </div>
      <div className={s.entries}>
        {run.entries.map((entry, index) => {
          const label = `${entry.providerId}/${entry.modelId}`
          const current = entry.branchId !== undefined && entry.branchId === currentBranchId
          return (
            /* 三类判的第三类:结构性的行(视觉本该定制),清 UA 归基座。 */
            <ButtonBase
              key={`${index}:${label}`}
              className={s.entry}
              disabled={entry.branchId === undefined || !show}
              aria-current={current || undefined}
              aria-label={t('chat.compare.show', { model: label })}
              data-compare-entry={label}
              data-compare-entry-status={entry.status}
              onClick={() => {
                if (entry.branchId !== undefined) show?.(entry.branchId)
              }}
            >
              <StatusDot tone={ENTRY_TONE[entry.status]} />
              <span className={s.model}>{label}</span>
              <span className={s.word}>{current ? t('chat.compare.entry.current') : t(ENTRY_WORD[entry.status])}</span>
            </ButtonBase>
          )
        })}
      </div>
      {verdict.length > 0 && (
        <Fold defaultOpen>
          <div className={s.verdict}>
            <FoldTrigger className={s.verdictHead} data-testid="chat-compare-verdict-toggle">
              <span>{t('chat.compare.verdict')}</span>
              <ChevronDown className={s.chevron} strokeWidth={1.9} aria-hidden="true" />
            </FoldTrigger>
            <FoldBody className={`${chat.row} typeset`} data-testid="chat-compare-verdict">
              {verdict.map(({ block, offset }, index) => (
                <BlockView key={blockKey(origin, index, block, offset)} block={block} ctx={{ messageId: origin, streaming: false, sessionId }} />
              ))}
            </FoldBody>
          </div>
        </Fold>
      )}
    </Card>
  )
})
