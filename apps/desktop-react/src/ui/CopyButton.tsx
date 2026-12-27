import { useEffect, useRef, useState } from 'react'
import { Check, Copy } from '../components/icons'
import { COPY_FEEDBACK_MS } from '../components/motion'
import { useT } from '../i18n'
import { copyText } from '../services/clipboard'
import { announce } from './a11y/live-region'
import { IconButton } from './IconButton'

export function CopyButton({ text, label, testId }: { text: string; label: string; testId?: string }) {
  const t = useT()
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = async () => {
    const done = await copyText(text)
    setCopied(done)
    announce(t(done ? 'common.copied' : 'common.copyFailed'))
    clearTimeout(timer.current)
    if (done) timer.current = setTimeout(() => setCopied(false), COPY_FEEDBACK_MS)
  }
  return <IconButton icon={copied ? Check : Copy} size="sm" label={copied ? t('common.copied') : label} onClick={() => void copy()} {...(testId ? { testId } : {})} />
}
