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
 * 一条 = 一颗按钮:点它进那条会话(与列表里点行同一个动作,由调用方递)。卡片里的按钮各占一个 Tab 位 ——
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
  currentId,
  t,
  onEnter,
}: {
  items: readonly AttentionCardItem[]
  /** 一共几条(卡片最多列 `ATTENTION_MAX` 条,标题旁边报总数)。 */
  total: number
  currentId: string | null
  t: TFn
  onEnter: (sessionId: string) => void
}) {
  if (items.length === 0) return null
  return (
    <Card
      className={s.attention}
      titleAs="h2"
      title={<span className={s.title}>{t('sessionSidebar.attention')}</span>}
      note={<span className={s.count}>{total}</span>}
      data-testid="session-attention"
    >
      <ul className={s.list}>
        {items.map((item) => (
          <li key={item.sessionId}>
            <ButtonBase
              className={s.item}
              data-kind={item.kind}
              data-testid={`session-attention-${item.sessionId}`}
              aria-current={item.sessionId === currentId ? 'true' : undefined}
              onClick={() => onEnter(item.sessionId)}
            >
              <PresenceMark kind={item.kind} />
              <span className={s.body}>
                <span className={s.line}>
                  <span className={s.name}>{item.title}</span>
                  <span className={s.time}>{item.time}</span>
                </span>
                <span className={s.sub}>{t(STATE_LABEL[item.kind])}</span>
              </span>
            </ButtonBase>
          </li>
        ))}
      </ul>
    </Card>
  )
})
