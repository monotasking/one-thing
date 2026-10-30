import { CircleAlert } from '../../components/icons'
import { useEffect, useState } from 'react'
import { useAsyncPending, useMutation, useQuery } from '../../data/kernel'
import type { TimerEntry, TimersBackend, TimerView } from '../../data/timers-backend'
import { timersBackend } from '../../data/timers-source'
import { useT, type MessageKey, type TFn } from '../../i18n'
import { useTimeOf } from '../../tasks/use-time-of'
import { AsyncButton } from '../../ui/AsyncButton'
import { Button } from '../../ui/Button'
import { useConfirm } from '../../ui/Dialog'
import { Field, useFieldControlProps } from '../../ui/Field'
import { Input } from '../../ui/Input'
import { Empty, EmptyHeader, EmptyTitle } from '../../ui/Empty'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '../../ui/Item'
import { StatusDot } from '../../ui/StatusDot'
import { useCurrentSpaceId } from '../../workspace/current'
import shared from './Settings.module.css'
import s from './TimerPanel.module.css'
import { Alert, AlertDescription, AlertTitle } from '../../ui/Alert'

/**
 * 扩展页「定时器」那只扩展的详情(10-26;登记在 `extension-panels.tsx`,数据层 `data/timers-backend.ts`)。按自动画的表单画不出来:
 * 它的设置是一整列定时器。
 *
 * 一条一行:名字、什么时候到点(五段写法)、下次几点、到点起哪个流程、有问题时的原话;右边「编辑」「删除」。「添加定时」在列表下面。
 * 编辑就地展开成三格(名字、时间、时区)+「取消」「保存」;到点起的流程与交进去的东西界面不改,原样带着写回去。
 *
 * ── 三张状态表 ────────────────────────────────────────────────────────────
 * 生命周期:住在扩展详情的「设置」一节里;读数一个工作区一格,寿命归数据层;编辑草稿是这一块的本地状态(同时只编一条)。
 * UI 生命状态:首载一句「正在读取」;读不到一行原话;一条都没有一句「没有定时」;写法认不出 / 时区不认识 / 名字重复由后端说,画在
 * 那一行;超量纵向长表、单行截断。
 * UI 交互状态:「保存」AsyncButton(按工作区忙;名字或时间空着时说一句、不发);「删除」先问一句;失败的原话画在表单下面。
 */
export function TimerPanel() {
  const t = useT()
  const backend = timersBackend()
  const spaceId = useCurrentSpaceId()
  if (!backend) return null
  return <TimerBody backend={backend} spaceId={spaceId} t={t} />
}

interface Draft {
  /** 编的是哪一条(新加的为 null)。 */
  readonly original: string | null
  readonly id: string
  readonly cron: string
  readonly timezone: string
}

function TimerBody({ backend, spaceId, t }: { backend: TimersBackend; spaceId: string; t: TFn }) {
  const query = backend.timers(spaceId)
  const { data, error, phase } = useQuery(query)
  const [draft, setDraft] = useState<Draft | null>(null)
  const confirm = useConfirm()
  useEffect(() => {
    void query.ensure()
  }, [query])

  const write = async (change: (entries: TimerEntry[]) => TimerEntry[]): Promise<boolean> => {
    const entries = change([...(await backend.entries(spaceId))])
    return (await backend.save.run({ spaceId, entries })) !== undefined
  }
  const remove = async (timer: TimerView) => {
    if (!(await confirm({ title: t('timers.removeTitle', { name: timer.id }), confirmLabel: t('timers.remove') }))) return
    await write((entries) => entries.filter((entry) => entry.id !== timer.id))
  }

  if (!data) {
    if (error) return <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{t('timers.loadFailed')}</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>
    return phase === 'initial' ? <div className={shared.sectionNote} role="status">{t('timers.loading')}</div> : null
  }
  return (
    <div className={s.panel} data-testid="timer-panel">
      {data.length === 0 && !draft ? (
        <Empty variant="outline">
          <EmptyHeader>
            <EmptyTitle>{t('timers.empty')}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : null}
      {data.length > 0 ? (
        <ItemGroup>
          {data.map((timer) =>
            draft?.original === timer.id ? (
              <Item key={timer.id} variant="outline" size="sm">
                <ItemContent>
                  <DraftForm backend={backend} spaceId={spaceId} draft={draft} setDraft={setDraft} taken={data.map((one) => one.id)} write={write} t={t} />
                </ItemContent>
              </Item>
            ) : (
              <TimerRow
                key={timer.id}
                timer={timer}
                t={t}
                onEdit={() => setDraft({ original: timer.id, id: timer.id, cron: timer.cron, timezone: timer.timezone ?? '' })}
                onRemove={() => void remove(timer)}
                busy={draft !== null}
              />
            ),
          )}
        </ItemGroup>
      ) : null}
      {draft?.original === null ? (
        <Item variant="outline" size="sm">
          <ItemContent>
            <DraftForm backend={backend} spaceId={spaceId} draft={draft} setDraft={setDraft} taken={data.map((one) => one.id)} write={write} t={t} />
          </ItemContent>
        </Item>
      ) : null}
      {draft === null ? (
        <div>
          <Button variant="secondary" data-testid="timer-add" onClick={() => setDraft({ original: null, id: '', cron: '', timezone: '' })}>
            {t('timers.add')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

function TimerRow({ timer, t, onEdit, onRemove, busy }: { timer: TimerView; t: TFn; onEdit: () => void; onRemove: () => void; busy: boolean }) {
  const timeOf = useTimeOf()
  const when = timer.nextAt !== null ? t('tasks.nextAt', { time: timeOf(timer.nextAt) }) : timer.problems.length > 0 ? null : t('tasks.noNext')
  const meta = [timer.cron, timer.timezone, when, timer.workflowTitle !== null ? t('tasks.startsTask', { title: timer.workflowTitle || t('tasks.untitled') }) : null].filter(Boolean).join(' · ')
  return (
    <Item variant="outline" size="sm" data-testid="timer-entry" data-timer-id={timer.id}>
      <ItemMedia variant="icon">
        <StatusDot tone={timer.problems.length > 0 ? 'warn' : timer.nextAt !== null ? 'ok' : 'off'} size="sm" />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>{timer.id}</ItemTitle>
        <ItemDescription data-testid="timer-entry-meta">{meta}</ItemDescription>
        {timer.problems.map((problem) => (
          <ItemDescription key={problem} data-testid="timer-entry-problem">{problem}</ItemDescription>
        ))}
      </ItemContent>
      <ItemActions>
        <Button disabled={busy} data-testid="timer-edit" onClick={onEdit}>{t('timers.edit')}</Button>
        <Button disabled={busy} data-testid="timer-remove" onClick={onRemove}>{t('timers.remove')}</Button>
      </ItemActions>
    </Item>
  )
}

function DraftForm({
  backend,
  spaceId,
  draft,
  setDraft,
  taken,
  write,
  t,
}: {
  backend: TimersBackend
  spaceId: string
  draft: Draft
  setDraft: (draft: Draft | null) => void
  taken: readonly string[]
  write: (change: (entries: TimerEntry[]) => TimerEntry[]) => Promise<boolean>
  t: TFn
}) {
  const saving = useAsyncPending(backend.save, spaceId)
  const saveError = useMutation(backend.save).error
  const [problem, setProblem] = useState<MessageKey | null>(null)
  const save = async () => {
    const id = draft.id.trim()
    const cron = draft.cron.trim()
    const timezone = draft.timezone.trim()
    if (!id) return setProblem('timers.nameEmpty')
    if (!cron) return setProblem('timers.whenEmpty')
    if (id !== draft.original && taken.includes(id)) return setProblem('timers.nameTaken')
    setProblem(null)
    const ok = await write((entries) => {
      const index = draft.original === null ? -1 : entries.findIndex((entry) => entry.id === draft.original)
      const base = index >= 0 ? entries[index]! : undefined
      const next: TimerEntry = { ...base, id, cron, ...(timezone ? { timezone } : {}) }
      if (!timezone && 'timezone' in next) delete (next as { timezone?: string }).timezone
      if (index >= 0) entries[index] = next
      else entries.push(next)
      return entries
    })
    if (ok) setDraft(null)
  }
  return (
    <div className={s.form} data-testid="timer-form">
      <Field label={t('timers.name')} size="sm">
        <DraftInput value={draft.id} onChange={(id) => setDraft({ ...draft, id })} testId="timer-form-name" />
      </Field>
      <Field label={t('timers.when')} help={t('timers.whenHelp')} size="sm">
        <DraftInput value={draft.cron} onChange={(cron) => setDraft({ ...draft, cron })} testId="timer-form-when" mono />
      </Field>
      <Field label={t('timers.timezone')} size="sm">
        <DraftInput value={draft.timezone} onChange={(timezone) => setDraft({ ...draft, timezone })} testId="timer-form-timezone" placeholder={t('timers.timezoneLocal')} />
      </Field>
      {problem ? <div className={s.feedback} role="alert">{t(problem)}</div> : null}
      {saveError && !problem ? <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{t('timers.saveFailed')}</AlertTitle><AlertDescription>{saveError}</AlertDescription></Alert> : null}
      <div className={s.formActions}>
        <Button disabled={saving} onClick={() => setDraft(null)}>{t('common.cancel')}</Button>
        <AsyncButton variant="primary" action={backend.save} pendingKey={spaceId} pendingLabel={t('timers.saving')} data-testid="timer-save" onClick={() => void save()}>
          {t('timers.save')}
        </AsyncButton>
      </div>
    </div>
  )
}

function DraftInput({ value, onChange, testId, placeholder, mono = false }: { value: string; onChange: (value: string) => void; testId: string; placeholder?: string; mono?: boolean }) {
  const field = useFieldControlProps()
  return <Input {...field} size="sm" className={mono ? s.mono : undefined} value={value} onValueChange={onChange} placeholder={placeholder} data-testid={testId} />
}
