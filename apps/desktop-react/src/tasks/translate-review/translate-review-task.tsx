import { CircleAlert } from '../../components/icons'
import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '../../data/kernel'
import { TRANSLATE_REVIEW_KIND, type TranslateReviewBackend } from '../../data/translate-review-backend'
import { translateReviewBackend } from '../../data/translate-review-source'
import { useT } from '../../i18n'
import { AsyncButton } from '../../ui/AsyncButton'
import { Button } from '../../ui/Button'
import { Field, useFieldControlProps } from '../../ui/Field'
import { Input } from '../../ui/Input'
import { TextArea } from '../../ui/TextArea'
import type { TaskKindSpec, TaskStarterProps } from '../task-kinds'
import s from './translate-review-task.module.css'
import { Alert, AlertDescription, AlertTitle } from '../../ui/Alert'

/**
 * **翻译审校**在任务面里的那一行(10-26;登记在 `../task-kinds.ts`,数据层 `data/translate-review-backend.ts`)。
 *
 * 契约能做的就三件:起一次(原文 + 译成什么)、看译文与终稿、中间那一步「等你确认」(带一句给审校的备注)。确认、拒绝、暂停、取消、
 * 过程都是任务面通用的那一套;这里只有「新建」那张表与结果那一块(原文 / 译文 / 终稿)。
 *
 * ── 三张状态表 ────────────────────────────────────────────────────────────
 * 生命周期:表住在任务面的「新建」那一屏(离开就丢草稿,与在页里点「取消」同一个口径);结果那一块住在详情里,读数一个任务一格,
 * 寿命归数据层,那个任务又记了一条就后台对账。
 * UI 生命状态:表 —— 「译成」先空着,缺省值读到了填进去(人已经改过就不动);起不成一行原话。结果 —— 首载一句「正在读取」;
 * 译文 / 终稿还没出来那一格写「还没有」;超量(长文)块内换行、不截断,面自己滚。
 * UI 交互状态:「开始」AsyncButton(原文空时禁灰,起的那一下忙态);「取消」回列表。
 */
function Starter(props: TaskStarterProps) {
  const backend = translateReviewBackend()
  return backend ? <StarterBody backend={backend} {...props} /> : null
}

function StarterBody({ backend, spaceId, onStarted, onCancel }: TaskStarterProps & { backend: TranslateReviewBackend }) {
  const t = useT()
  const [text, setText] = useState('')
  const [target, setTarget] = useState<string | null>(null)
  const targetQuery = backend.defaultTarget()
  const defaultTarget = useQuery(targetQuery).data
  useEffect(() => {
    void targetQuery.ensure()
  }, [targetQuery])
  const shownTarget = target ?? defaultTarget ?? ''
  const start = async () => {
    const jobId = await backend.start.run({ text, target: shownTarget, spaceId })
    if (jobId) onStarted(jobId)
  }
  const error = useMutation(backend.start).error
  return (
    <div className={s.form} data-testid="translate-review-form">
      <Field label={t('translateReview.source')}>
        <SourceBox value={text} onChange={setText} />
      </Field>
      <Field label={t('translateReview.target')}>
        <TargetBox value={shownTarget} onChange={setTarget} />
      </Field>
      {error ? <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{t('translateReview.startFailed')}</AlertTitle><AlertDescription>{error}</AlertDescription></Alert> : null}
      <div className={s.actions}>
        <Button onClick={onCancel}>{t('common.cancel')}</Button>
        <AsyncButton
          variant="primary"
          action={backend.start}
          pendingLabel={t('translateReview.starting')}
          disabled={text.trim() === ''}
          data-testid="translate-review-start"
          onClick={() => void start()}
        >
          {t('translateReview.start')}
        </AsyncButton>
      </div>
    </div>
  )
}

function SourceBox({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const field = useFieldControlProps()
  return <TextArea {...field} rows={6} value={value} onValueChange={onChange} data-testid="translate-review-text" />
}

function TargetBox({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const field = useFieldControlProps()
  return <Input {...field} size="sm" value={value} onValueChange={onChange} data-testid="translate-review-target" />
}

function Result(props: { jobId: string; input: unknown }) {
  const backend = translateReviewBackend()
  return backend ? <ResultBody backend={backend} {...props} /> : null
}

function ResultBody({ backend, jobId, input }: { backend: TranslateReviewBackend; jobId: string; input: unknown }) {
  const t = useT()
  const query = backend.result(jobId)
  const { data } = useQuery(query)
  useEffect(() => {
    void query.ensure()
  }, [query])
  const source = typeof (input as { text?: unknown } | null)?.text === 'string' ? (input as { text: string }).text : null
  const target = typeof (input as { target?: unknown } | null)?.target === 'string' ? (input as { target: string }).target : null
  return (
    <div className={s.result} data-testid="translate-review-result">
      {source !== null ? <Block title={t('translateReview.source')} text={source} testId="translate-review-source" /> : null}
      <Block title={target ? t('translateReview.translationTo', { target }) : t('translateReview.translation')} text={data?.translation ?? null} testId="translate-review-translation" />
      <Block title={t('translateReview.final')} text={data?.final ?? null} testId="translate-review-final" />
    </div>
  )
}

function Block({ title, text, testId }: { title: string; text: string | null; testId: string }) {
  const t = useT()
  return (
    <div className={s.block} data-testid={testId} data-ready={text !== null ? 'true' : 'false'}>
      <span className={s.blockTitle}>{title}</span>
      <div className={text === null ? `${s.blockText} ${s.blockEmpty}` : s.blockText}>{text ?? t('translateReview.notYet')}</div>
    </div>
  )
}

export const translateReviewTask: TaskKindSpec = {
  kind: TRANSLATE_REVIEW_KIND,
  requires: 'translateReview',
  titleKey: 'translateReview.name',
  Starter,
  Result,
}
