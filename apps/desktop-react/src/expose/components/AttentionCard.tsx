import { memo } from 'react'
import { ButtonBase } from '../../ui/ButtonBase'
import { Card } from '../../ui/Card'
import type { TFn } from '../../i18n'
import type { AttentionKind } from '../attention-model'
import { PresenceMark } from './PresenceMark'
import s from './AttentionCard.module.css'

/**
 * **「需要你」那张卡片**(2026-12-25 卡片分层,用户挑定;样稿「onething 桌面端改版样稿」画布「Sessions 侧栏」页)。
 *
 * 卡片本身是 `ui/Card`(组件消费义务),这里只改它的间距与浮起来的那层阴影。
 *
 * 侧栏是一块小看板:最上面浮起来一张白卡片,只放「此刻要你动手或正在跑」的几条会话(等你批准 → 上一轮失败 →
 * 在跑,哪几条由 `attention-model.ts` 判),其余会话平铺在底下的列表里。层次靠「浮起来 / 平铺」分,
 * 不靠换底色:状态色只上那一枚记号(验收第 1 轴)。
 *
 * 一条 = 一颗按钮:点它进那条会话(与列表里点行同一个动作,由调用方递)。条与条之间一道细线;
 * 当前开着的那条不在卡片里铺选中底 —— 选中只在列表那一处画一次。卡片里的按钮各占一个 Tab 位 ——
 * 它们是屈指可数的几条急事,与列表那棵「只占一个 Tab 位」的树不是一回事。
 *
 * 一条都没有时整张卡片不在场(不画一张空卡片说「没事」)。
 */
export interface AttentionCardItem {
  readonly sessionId: string
  readonly kind: AttentionKind
  readonly title: string
  readonly time: string
}

const STATE_LABEL = {
  running: 'sessionPreview.stateRunning',
  permission: 'sessionPreview.statePermission',
  failed: 'sessionPreview.stateFailed',
} as const

export const AttentionCard = memo(function AttentionCard({
  items,
  total,
  t,
  onEnter,
}: {
  items: readonly AttentionCardItem[]
  /** 一共几条要你动手(卡片最多列 `ATTENTION_MAX` 条,标题旁边报总数)。 */
  total: number
  t: TFn
  onEnter: (sessionId: string) => void
}) {
  const needs = items.filter((item) => item.kind !== 'running')
  const running = items.filter((item) => item.kind === 'running')
  if (items.length === 0) return null
  return (
    <div className={s.stack} data-testid="session-attention">
      {needs.length > 0 && (
        <Card
          className={s.attention}
          titleAs="h2"
          title={<span className={s.title}>{t('sessionSidebar.attention')}</span>}
          note={<span className={s.count}>{total}</span>}
        >
          <ul className={s.list}>
            {needs.map((item) => (
              <li key={item.sessionId} className={s.entry}>
                <AttentionItem item={item} t={t} onEnter={onEnter} />
              </li>
            ))}
          </ul>
        </Card>
      )}
      {/* 在跑的那几条另起一张卡片(样稿:「需要你」下面一张小卡片)—— 它们不要你动手,只是让你知道它们在动。 */}
      {running.length > 0 && (
        <Card className={s.attention} data-testid="session-running">
          <ul className={s.list}>
            {running.map((item) => (
              <li key={item.sessionId} className={s.entry}>
                <AttentionItem item={item} t={t} onEnter={onEnter} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
})

function AttentionItem({ item, t, onEnter }: { item: AttentionCardItem; t: TFn; onEnter: (sessionId: string) => void }) {
  return (
    <ButtonBase
      className={s.item}
      data-kind={item.kind}
      data-testid={`session-attention-${item.sessionId}`}
      onClick={() => onEnter(item.sessionId)}
    >
      <PresenceMark kind={item.kind} />
      <span className={s.body}>
        <span className={s.line}>
          <span className={s.name}>{item.title}</span>
          {item.kind === 'running' ? (
            <span className={s.live}>{t('sessionSidebar.running')}</span>
          ) : (
            <span className={s.time}>{item.time}</span>
          )}
        </span>
        <span className={s.sub}>{t(STATE_LABEL[item.kind])}</span>
      </span>
    </ButtonBase>
  )
}
