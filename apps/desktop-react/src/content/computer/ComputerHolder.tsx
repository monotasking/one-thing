import { Square } from '../../components/icons'
import { computerHolderSource, useComputerHolder } from '../../data/computer-source'
import { useAsyncPending } from '../../data/kernel'
import { useT } from '../../i18n'
import { Button } from '../../ui/Button'
import { StatusDot } from '../../ui/StatusDot'
import { Tooltip } from '../../ui/Tooltip'
import s from './ComputerHolder.module.css'

/**
 * 标题栏上「正在操控 某 app」那一格:模型正经电脑操控碰你 Mac 上的 app 时才出现,
 * 点一下停住占着电脑的那个会话(中止它正在跑的那一轮,租约随之还掉,这一格消失)。
 */
export function ComputerHolder() {
  const holder = useComputerHolder()
  const source = computerHolderSource()
  const pending = useAsyncPending(source?.stop, holder?.sessionId)
  const t = useT()
  if (!holder || !source) return null
  const text = holder.app ? t('computer.holding', { app: holder.app }) : t('computer.holdingAny')
  return (
    <Tooltip content={t('computer.stopHint')}>
      <Button
        variant="ghost"
        size="xs"
        className={s.button}
        aria-label={t('computer.stop', { what: text })}
        data-testid="computer-holder"
        disabled={pending}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => void source.stop.run({ sessionId: holder.sessionId })}
      >
        <StatusDot tone="warn" />
        <span className={s.text}>{pending ? t('computer.stopping') : text}</span>
        <Square className={s.glyph} strokeWidth={1.75} aria-hidden="true" />
      </Button>
    </Tooltip>
  )
}
