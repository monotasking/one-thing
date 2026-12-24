import { useRef } from 'react'
import type { KeyboardEventHandler, Ref } from 'react'
import { useT } from '../i18n'
import type { WhenPhrase } from './automation-phrase'
import s from './SentenceField.module.css'

export function SentenceField({
  ref,
  value,
  phrase,
  disabled,
  onChange,
  onKeyDown,
}: {
  ref: Ref<HTMLTextAreaElement>
  value: string
  phrase: WhenPhrase | null
  disabled: boolean
  onChange: (value: string) => void
  onKeyDown: KeyboardEventHandler<HTMLTextAreaElement>
}) {
  const t = useT()
  const shade = useRef<HTMLDivElement>(null)
  return (
    <div className={s.sentence}>
      <div ref={shade} className={s.shade} aria-hidden="true">
        {phrase ? (
          <>
            {value.slice(0, phrase.start)}
            <mark className={s.when} data-testid="automation-phrase">{value.slice(phrase.start, phrase.end)}</mark>
            {value.slice(phrase.end)}
          </>
        ) : null}
      </div>
      <textarea
        ref={ref}
        className={s.input}
        value={value}
        disabled={disabled}
        rows={2}
        placeholder={t('automation.placeholder')}
        aria-label={t('automation.new')}
        data-testid="automation-sentence"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        onScroll={(event) => {
          if (shade.current) shade.current.scrollTop = event.currentTarget.scrollTop
        }}
      />
    </div>
  )
}
