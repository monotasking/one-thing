import { CircleAlert } from '../components/icons'
import { useEffect } from 'react'
import { useQuery } from '../data/kernel'
import type { TimersBackend, TimerView } from '../data/timers-backend'
import { timersBackend } from '../data/timers-source'
import { useT, type TFn } from '../i18n'
import { openSettingsExtension } from '../content/settings/extension-link'
import { Button } from '../ui/Button'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '../ui/Item'
import { StatusDot } from '../ui/StatusDot'
import { useTimeOf } from './use-time-of'
import s from './TasksPanel.module.css'
import { Alert, AlertDescription, AlertTitle } from '../ui/Alert'

/**
 * 任务面列表屏最下面那一节「定时」(10-26;数据层 `data/timers-backend.ts`)。每条:名字、什么时候到点(那一串写法)、下次几点、
 * 到点起哪个流程、有问题时的原话。改要去设置里(扩展页「定时器」的详情,「管理定时」深链过去)。
 *
 * 三张状态表:读数一个工作区一格(到点之后数据层自己再问一次,「下次」跟着往后挪);首载与读不到都不占地方(这一节是附带的,不抢
 * 任务列表的位置 —— 读不到一行原话);一条都没有一句「没有定时」;超量纵向长表、单行截断;只有「管理定时」一颗钮。
 */
export function TimersSection({ spaceId }: { spaceId: string }) {
  const backend = timersBackend()
  if (!backend) return null
  return <TimersBody backend={backend} spaceId={spaceId} />
}

function TimersBody({ backend, spaceId }: { backend: TimersBackend; spaceId: string }) {
  const t = useT()
  const query = backend.timers(spaceId)
  const { data, error } = useQuery(query)
  useEffect(() => {
    void query.ensure()
  }, [query])
  return (
    <section className={s.group} data-testid="tasks-timers">
      <div className={s.sectionTop}>
        <h3 className={s.groupLabel}>{t('tasks.sectionTimers')}</h3>
        <Button variant="ghost" className={s.inlineAction} data-testid="tasks-manage-timers" onClick={() => openSettingsExtension('timer')}>
          {t('tasks.manageTimers')}
        </Button>
      </div>
      {error && !data ? <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{t('tasks.timersFailed')}</AlertTitle><AlertDescription>{error}</AlertDescription></Alert> : null}
      {data && data.length === 0 ? <p className={s.noneInline}>{t('tasks.timersEmpty')}</p> : null}
      {data && data.length > 0 ? (
        <ItemGroup>
          {data.map((timer) => (
            <TimerRow key={timer.id} timer={timer} t={t} />
          ))}
        </ItemGroup>
      ) : null}
    </section>
  )
}

function TimerRow({ timer, t }: { timer: TimerView; t: TFn }) {
  const timeOf = useTimeOf()
  const problem = timer.problems[0]
  const when = timer.nextAt !== null ? t('tasks.nextAt', { time: timeOf(timer.nextAt) }) : problem ? null : t('tasks.noNext')
  const meta = [timer.cron, when, timer.workflowTitle !== null ? t('tasks.startsTask', { title: timer.workflowTitle || t('tasks.untitled') }) : null].filter(Boolean).join(' · ')
  return (
    <Item variant="outline" size="sm" data-testid="timer-row" data-timer-id={timer.id} data-next-at={timer.nextAt ?? undefined}>
      <ItemMedia variant="icon">
        <StatusDot tone={problem ? 'warn' : timer.nextAt !== null ? 'ok' : 'off'} size="sm" />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>{timer.id}</ItemTitle>
        <ItemDescription>{meta}</ItemDescription>
        {problem ? <ItemDescription>{problem}</ItemDescription> : null}
      </ItemContent>
    </Item>
  )
}
