import { useLayoutEffect, type KeyboardEvent, type RefObject } from 'react'
import { useFocusScope } from '../../focus/useFocusScope'
import { useT } from '../../i18n'
import { openExternal } from '../../platform/open-external'
import { notify } from '../../services/notify'
import { Button } from '../../ui/Button'
import { ButtonBase } from '../../ui/ButtonBase'
import { Tooltip } from '../../ui/Tooltip'
import { useComposerStoreOf } from '../store'
import { useComposerSessionId } from '../session-context'
import {
  askAllAnswered,
  askAnswerText,
  askAnsweredCount,
  askMaxRows,
  isCustomAnswer,
} from '../transitions'
import type { AskSpec } from '../types'
import s from './Composer.module.css'

const ROW_H = 36
const ROW_GAP = 5

export function AskForm({
  spec,
  freeRef,
}: {
  spec: AskSpec
  freeRef: RefObject<HTMLSpanElement | null>
}) {
  const t = useT()
  const sessionId = useComposerSessionId()
  const answers = useComposerStoreOf(sessionId, (st) => st.askAnswers)
  const idx = useComposerStoreOf(sessionId, (st) => st.askIdx)
  const answer = useComposerStoreOf(sessionId, (st) => st.answerAsk)
  const setCustom = useComposerStoreOf(sessionId, (st) => st.setAskCustom)
  const move = useComposerStoreOf(sessionId, (st) => st.moveAsk)
  const submit = useComposerStoreOf(sessionId, (st) => st.submitAsk)
  const reject = useComposerStoreOf(sessionId, (st) => st.rejectAsk)
  const submitting = useComposerStoreOf(sessionId, (st) => st.askSubmitting)
  const error = useComposerStoreOf(sessionId, (st) => st.askError)
  const { activate } = useFocusScope()

  const question = spec.questions[idx]
  const ans = answers[idx]
  const freeText = question && isCustomAnswer(question, ans) && typeof ans === 'string' ? ans : ''
  useLayoutEffect(() => {
    const element = freeRef.current
    if (element && element.textContent?.trim() !== freeText.trim()) element.textContent = freeText
  }, [freeRef, freeText, idx, spec])
  if (!question) return null

  const picked = new Set(Array.isArray(ans) ? ans : [])
  const customOn = isCustomAnswer(question, ans)
  const done = askAnsweredCount(answers)
  const all = askAllAnswered(spec, answers)
  const rows = askMaxRows(spec)

  const onFreeKey = (e: KeyboardEvent<HTMLSpanElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
    e.preventDefault()
    setCustom(freeRef.current?.textContent ?? '')
  }

  const onSubmit = () => {
    submit(
      spec.questions.map((q, i) => ({
        tag: q.tag,
        answer: askAnswerText(q, answers[i], t('ask.joiner')),
      })),
    )
  }

  return (
    <div className={s.askForm}>
      <div className={s.askTop}>
        
        <ButtonBase
          className={s.askArrow}
          aria-label={t('ask.prev')}
          disabled={idx === 0}
          onClick={() => move(-1)}
        >
          ‹
        </ButtonBase>
        <span className={s.askStep}>
          {t('ask.step', { index: idx + 1, total: spec.questions.length })}
        </span>
        <ButtonBase
          className={s.askArrow}
          aria-label={t('ask.next')}
          disabled={idx === spec.questions.length - 1}
          onClick={() => move(1)}
        >
          ›
        </ButtonBase>
        <span className={s.askQ}>
          {question.q}
          {question.multi && <span className={s.askMulti}>{t('ask.multi')}</span>}
        </span>
        
        <Button variant="danger" className={s.askReject} onClick={reject} disabled={submitting}>
          {t('ask.reject')}
        </Button>
      </div>

      {question.link && (
        <div className={s.askLink}>
          <Tooltip content={question.link.url}>
            <Button
              onClick={() => {
                const url = question.link?.url
                if (!url) return
                void openExternal(url).catch((error: unknown) => {
                  notify({
                    level: 'warn',
                    source: 'chat.interaction',
                    title: t('chat.ref.openLinkFailed'),
                    ...(error instanceof Error && error.message ? { body: error.message } : {}),
                  })
                })
              }}
            >
              {t('ask.openLink')}
            </Button>
          </Tooltip>
          <span className={s.askLinkHost}>{question.link.host}</span>
        </div>
      )}

      <div
        className={s.askBars}
        style={{ minHeight: `${rows * ROW_H + (rows - 1) * ROW_GAP}px` }}
      >
        {question.opts.map((o, i) => {
          const on = question.multi ? picked.has(i) : ans === o.l
          const mark = [s.askMark, question.multi ? s.askMarkSquare : '', on ? s.askMarkOn : '']
            .filter(Boolean)
            .join(' ')
          return (
            <ButtonBase
              key={o.l}
              className={on ? `${s.askBar} ${s.askBarOn}` : s.askBar}
              aria-pressed={on}
              data-ask-option=""
              disabled={submitting}
              onClick={() => answer(i)}
            >
              <span className={mark} aria-hidden="true" />
              <span className={s.askLabel}>{o.l}</span>
              <span className={s.askDesc}>{o.d}</span>
            </ButtonBase>
          )
        })}

        
        
        {question.allowFreeText !== false && <div
          className={customOn ? `${s.askBar} ${s.askBarOn} ${s.askOther}` : `${s.askBar} ${s.askOther}`}
          data-focus-ring="text"
        >
          <span
            className={customOn ? `${s.askMark} ${s.askMarkOn}` : s.askMark}
            data-focus-ring-tone={customOn ? 'on-accent' : undefined}
            role="button"
            tabIndex={0}
            aria-label={t('ask.other')}
            onClick={() => !submitting && (customOn ? setCustom('') : activate('open'))}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== ' ') return
              e.preventDefault()
              if (submitting) return
              if (customOn) setCustom('')
              else activate('open')
            }}
          />
          <span className={s.askLabel}>{t('ask.other')}</span>
          <span
            key={`free-${idx}`}
            ref={freeRef}
            className={s.askFree}
            contentEditable={!submitting}
            tabIndex={0}
            suppressContentEditableWarning
            role="textbox"
            aria-label={t('ask.otherPlaceholder')}
            data-placeholder={t('ask.otherPlaceholder')}
            onKeyDown={onFreeKey}
            onInput={(event) => setCustom(event.currentTarget.textContent ?? '')}
          />
        </div>}
      </div>

      <div className={s.askFoot}>
        <span className={s.askEsc}>{error ? <span role="alert">{error}</span> : t('ask.hint')}</span>
        
        <Button
          variant="primary"
          pill
          className={s.askSubmit}
          disabled={!all || submitting}
          onClick={onSubmit}
        >
          {submitting ? t('ask.sending') : t('ask.submit', { done, total: spec.questions.length })}
        </Button>
      </div>
    </div>
  )
}
