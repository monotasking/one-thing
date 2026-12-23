import { useEffect, useRef, useState } from 'react'
import { COPY_FEEDBACK_MS } from '../../components/motion'
import { useT } from '../../i18n'
import { copyText } from '../../services/clipboard'
import { announce } from '../../ui/a11y/live-region'
import { ButtonBase } from '../../ui/ButtonBase'
import { Tooltip } from '../../ui/Tooltip'
import s from './GitPanel.module.css'

const SHOWN = 10

export function CopyOid({ oid }: { oid: string }) {
  const t = useT()
  const [said, setSaid] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  const copy = async () => {
    const text = t((await copyText(oid)) ? 'common.copied' : 'common.copyFailed')
    setSaid(text)
    announce(text)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setSaid(null), COPY_FEEDBACK_MS)
  }

  return (
    <Tooltip content={t('git.copyOid')}>
      <ButtonBase className={s.oid} onClick={() => void copy()}>
        {said ?? oid.slice(0, SHOWN)}
      </ButtonBase>
    </Tooltip>
  )
}
