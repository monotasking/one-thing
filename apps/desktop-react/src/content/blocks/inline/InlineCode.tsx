import { useReferenceHost } from '../../../references/host-context'
import { localTargetOfCode } from '../../link-open'
import { LocalFileAction } from './LocalFileAction'
import s from './InlineRun.module.css'

export function InlineCode({ text, plain = false }: { text: string; plain?: boolean }) {
  const { cwd } = useReferenceHost()
  const code = <code className={s.code}>{text}</code>
  const target = plain ? null : localTargetOfCode(text, cwd)
  if (target === null) return code
  return (
    <LocalFileAction target={target} className={s.codeLink}>
      {code}
    </LocalFileAction>
  )
}
