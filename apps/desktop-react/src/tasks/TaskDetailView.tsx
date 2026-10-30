import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, CircleAlert } from '../components/icons'
import { useAsyncPending, useMutation, useQuery } from '../data/kernel'
import { taskEnded, type TaskDetail, type TaskStep, type TasksBackend } from '../data/tasks-backend'
import { focusElement } from '../focus/target'
import { useT, type TFn } from '../i18n'
import { AsyncButton } from '../ui/AsyncButton'
import { Button } from '../ui/Button'
import { useConfirm } from '../ui/Dialog'
import { Field, useFieldControlProps } from '../ui/Field'
import { StatusDot } from '../ui/StatusDot'
import { TextArea } from '../ui/TextArea'
import { enterSessionInWorkbench } from '../content/session-open'
import { taskKindOf } from './task-kinds'
import { eventSentence, statusKey, statusTone, stepKindKey, stepStateKey, stepStateTone, titleOf } from './task-words'
import { useClockOf, useTimeOf } from './use-time-of'
import s from './TasksPanel.module.css'
import { Alert, AlertDescription, AlertTitle } from '../ui/Alert'

/**
 * **任务面的详情屏**(10-26;外壳在 `TasksPanel.tsx`)。从上到下:
 *  · 头:「‹ 任务」、标题、状态一行(一点 + 状态 + 走到第几步 + 最近更新)、动作(在跑 / 在等 → 暂停;暂停了 / 被打断 → 继续;没结束 →
 *    取消任务,先问一句);
 *  · **等你确认**:走到要你确认的那一步时,这一块画在最上面、描强调色的边 —— 上一步的结果、一格备注(交给下一步)、「拒绝」「确认」;
 *  · 结果:这种任务登记了自己的结果视图就画它(翻译审校:原文 / 译文 / 终稿);
 *  · 步骤:按图的先后,每步是什么样的一步、走到哪了、产出了什么、在哪条会话里跑(「打开会话」);
 *  · 过程:一条条带时刻的事(开始、第 n 步开始 / 完成、等你确认、暂停、继续、结束,失败与取消带原因原话)。
 *
 * ── 三张状态表 ────────────────────────────────────────────────────────────
 * 生命周期:任务面里的一屏;读数一个任务一格,寿命归数据层,进出不重拉;那个任务又记了一条就后台对账。进来时焦点落在「‹ 任务」上。
 * 备注是这一屏的本地草稿(确认成了清空)。
 * UI 生命状态:首载一句「正在读取」;读不到一行原话;任务没了(那个 id 后端不认)同样一行原话;没有步骤(图不在快照里)不画那一节;
 * 超量(几十步、两百条过程、长产出)纵向长,产出块内换行并限高自己滚。
 * UI 交互状态:暂停 / 继续 / 取消 / 确认 AsyncButton 按任务忙;拒绝与取消先问;失败的原话画在动作那一行下面。
 */
export function TaskDetailView({ backend, jobId, onBack }: { backend: TasksBackend; jobId: string; onBack: () => void }) {
  const t = useT()
  const query = backend.detail(jobId)
  const { data, error, phase } = useQuery(query)
  const back = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    void query.ensure()
  }, [query])
  useEffect(() => {
    focusElement(back.current)
  }, [])
  return (
    <>
      <div className={s.head} data-testid="task-detail" data-task-id={jobId} data-task-status={data?.card.status} data-task-waiting={data?.card.waitingFor ?? undefined}>
        <Button variant="ghost" ref={back} data-testid="tasks-back" onClick={onBack}>
          <ChevronLeft className={s.buttonIcon} strokeWidth={1.75} aria-hidden="true" />
          {t('item.tasks')}
        </Button>
      </div>
      <div className={s.body}>
        {!data && phase === 'initial' && !error ? <p className={s.none} role="status">{t('tasks.loading')}</p> : null}
        {!data && error ? <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{t('tasks.loadFailed')}</AlertTitle><AlertDescription>{error}</AlertDescription></Alert> : null}
        {data ? <DetailBody backend={backend} detail={data} t={t} /> : null}
      </div>
    </>
  )
}

function DetailBody({ backend, detail, t }: { backend: TasksBackend; detail: TaskDetail; t: TFn }) {
  const timeOf = useTimeOf()
  const { card } = detail
  const title = titleOf(t, card)
  const kind = taskKindOf(detail.kind)
  const Result = kind?.Result
  const needsYou = card.status === 'waiting' && card.waitingFor === 'confirm'
  const total = detail.steps.length
  const meta = [
    t(statusKey(card)),
    detail.currentStep !== null && total > 0 ? t('tasks.stepOf', { current: detail.currentStep, total }) : null,
    card.updatedAt !== null ? t('tasks.updated', { time: timeOf(card.updatedAt) }) : null,
  ].filter(Boolean).join(' · ')
  return (
    <div className={s.screen}>
      <div className={s.detailHead}>
        <h3 className={s.screenTitle} data-testid="task-title">{title}</h3>
        <div className={s.statusLine}>
          <StatusDot tone={statusTone(card)} size="sm" />
          <span data-testid="task-status-text">{meta}</span>
        </div>
        {detail.endedReason && card.status !== 'completed' ? <div className={s.reason}>{detail.endedReason}</div> : null}
        <Actions backend={backend} detail={detail} title={title} t={t} />
      </div>
      {needsYou ? <ConfirmBlock backend={backend} detail={detail} title={title} t={t} /> : null}
      {Result ? (
        <section className={s.section}>
          <Result jobId={card.id} input={detail.input} />
        </section>
      ) : null}
      {total > 0 ? (
        <section className={s.section} data-testid="task-steps">
          <h4 className={s.sectionLabel}>{t('tasks.steps')}</h4>
          <ol className={s.steps}>
            {detail.steps.map((step, index) => (
              <StepRow key={step.id} step={step} index={index + 1} t={t} />
            ))}
          </ol>
        </section>
      ) : null}
      <History detail={detail} t={t} />
    </div>
  )
}

function Actions({ backend, detail, title, t }: { backend: TasksBackend; detail: TaskDetail; title: string; t: TFn }) {
  const confirmAsk = useConfirm()
  const { card } = detail
  const pauseError = useMutation(backend.pause).error
  const resumeError = useMutation(backend.resume).error
  const cancelError = useMutation(backend.cancel).error
  const canPause = card.status === 'running' || card.status === 'waiting'
  const canResume = card.status === 'paused' || card.status === 'interrupted'
  const canCancel = !taskEnded(card.status)
  const error = pauseError ?? resumeError ?? cancelError
  if (!canPause && !canResume && !canCancel) return null
  return (
    <>
      <div className={s.actions}>
        {canPause ? (
          <AsyncButton action={backend.pause} pendingKey={card.id} pendingLabel={t('tasks.pausing')} data-testid="task-pause" onClick={() => void backend.pause.run(card.id)}>
            {t('tasks.pause')}
          </AsyncButton>
        ) : null}
        {canResume ? (
          <AsyncButton action={backend.resume} pendingKey={card.id} pendingLabel={t('tasks.resuming')} data-testid="task-resume" onClick={() => void backend.resume.run(card.id)}>
            {t('tasks.resume')}
          </AsyncButton>
        ) : null}
        {canCancel ? (
          <AsyncButton
            action={backend.cancel}
            pendingKey={card.id}
            pendingLabel={t('tasks.cancelling')}
            data-testid="task-cancel"
            onClick={async () => {
              if (await confirmAsk({ title: t('tasks.cancelTitle', { title }), confirmLabel: t('tasks.cancel') })) void backend.cancel.run(card.id)
            }}
          >
            {t('tasks.cancel')}
          </AsyncButton>
        ) : null}
      </div>
      {error ? <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{t('tasks.actionFailed')}</AlertTitle><AlertDescription>{error}</AlertDescription></Alert> : null}
    </>
  )
}

/** 「等你确认」那一块:上一步的结果、备注、拒绝 / 确认。 */
function ConfirmBlock({ backend, detail, title, t }: { backend: TasksBackend; detail: TaskDetail; title: string; t: TFn }) {
  const confirmAsk = useConfirm()
  const [note, setNote] = useState('')
  const cancelling = useAsyncPending(backend.cancel, detail.card.id)
  const error = useMutation(backend.confirm).error
  const waitingAt = detail.steps.findIndex((step) => step.state === 'waiting')
  const previous = waitingAt > 0 ? [...detail.steps.slice(0, waitingAt)].reverse().find((step) => step.output !== null) : undefined
  return (
    <section className={s.confirmBlock} data-testid="task-confirm-block" aria-label={t('tasks.sectionWaiting')}>
      <h4 className={s.confirmTitle}>{t('tasks.sectionWaiting')}</h4>
      {previous?.output ? (
        <div className={s.outputBlock}>
          <span className={s.sectionLabel}>{t('tasks.previousOutput')}</span>
          <div className={s.output} data-testid="task-confirm-preview">{previous.output}</div>
        </div>
      ) : null}
      <Field label={t('tasks.note')} help={t('tasks.noteHelp')}>
        <NoteBox value={note} onChange={setNote} />
      </Field>
      {error ? <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{t('tasks.actionFailed')}</AlertTitle><AlertDescription>{error}</AlertDescription></Alert> : null}
      <div className={s.actions}>
        <Button
          disabled={cancelling}
          data-testid="task-reject"
          onClick={async () => {
            if (await confirmAsk({ title: t('tasks.rejectTitle', { title }), description: t('tasks.rejectBody'), confirmLabel: t('tasks.reject') })) void backend.cancel.run(detail.card.id)
          }}
        >
          {t('tasks.reject')}
        </Button>
        <AsyncButton
          variant="primary"
          action={backend.confirm}
          pendingKey={detail.card.id}
          pendingLabel={t('tasks.confirming')}
          data-testid="task-confirm"
          onClick={async () => {
            const done = await backend.confirm.run({ jobId: detail.card.id, ...(note.trim() ? { note: note.trim() } : {}) })
            if (done !== undefined) setNote('')
          }}
        >
          {t('tasks.confirm')}
        </AsyncButton>
      </div>
    </section>
  )
}

function NoteBox({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const field = useFieldControlProps()
  return <TextArea {...field} rows={2} value={value} onValueChange={onChange} data-testid="task-note" />
}

function StepRow({ step, index, t }: { step: TaskStep; index: number; t: TFn }) {
  const sessionId = step.sessionId
  return (
    <li className={s.step} data-testid="task-step" data-step-state={step.state}>
      <div className={s.stepHead}>
        <StatusDot tone={stepStateTone(step.state)} size="sm" />
        <span className={s.stepName}>{`${t('tasks.stepN', { n: index })} · ${t(stepKindKey(step.kind))}`}</span>
        <span className={s.stepState}>{t(stepStateKey(step.state))}</span>
        {sessionId ? (
          <Button variant="ghost" className={s.stepAction} data-testid="task-step-session" onClick={() => enterSessionInWorkbench(sessionId)}>
            {t('tasks.openSession')}
          </Button>
        ) : null}
      </div>
      {step.output ? <div className={s.output} data-testid="task-step-output">{step.output}</div> : null}
    </li>
  )
}

function History({ detail, t }: { detail: TaskDetail; t: TFn }) {
  const clockOf = useClockOf()
  if (detail.events.length === 0) return null
  return (
    <section className={s.section} data-testid="task-history">
      <h4 className={s.sectionLabel}>{t('tasks.history')}</h4>
      <ol className={s.history}>
        {detail.events.map((event) => (
          <li key={event.seq} className={s.historyRow} data-event={event.kind}>
            <span className={s.historyTime}>{clockOf(event.time)}</span>
            <span className={s.historyText}>
              {eventSentence(t, event)}
              {event.reason ? <span className={s.historyReason}>{` · ${event.reason}`}</span> : null}
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}
