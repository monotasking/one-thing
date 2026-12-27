import { useEffect } from 'react'
import { PictureInPicture2, Square } from '../../components/icons'
import { computerHolderSource, useComputerHolder } from '../../data/computer-source'
import { useAsyncPending } from '../../data/kernel'
import { useT } from '../../i18n'
import { canRunClientActions, computerMiniWindowViaHost, onComputerOpenSessionViaHost, setComputerStopHotkeyViaHost } from '../../platform/host'
import { enterSessionInWorkbench, openSessionAtHome } from '../session-open'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { StatusDot } from '../../ui/StatusDot'
import { Tooltip } from '../../ui/Tooltip'
import s from './ComputerHolder.module.css'

/**
 * 标题栏上「正在操控 某 app」那一格:模型正经电脑操控碰你 Mac 上的 app 时才出现,
 * 点一下停住占着电脑的那个会话(中止它正在跑的那一轮,租约随之还掉,这一格消失);它在场时也占着全局快捷键 ⌘⇧Esc。
 */
export function ComputerHolder() {
  const holder = useComputerHolder()
  const source = computerHolderSource()
  const pending = useAsyncPending(source?.stop, holder?.sessionId)
  const t = useT()
  const holding = holder !== null
  // 有人占着电脑时才占「停止」的全局快捷键(⌘⇧Esc),还掉就还给别的 app;按下之后由主进程自己问后端、中止那一轮。
  useEffect(() => {
    void setComputerStopHotkeyViaHost(holding)
  }, [holding])
  // 操控小窗口(第三期):报谁占着、要不要自动弹;开合与「停 3 秒再收」由主进程定(electron/computer-mini-window.ts)。
  const holderId = holder?.sessionId ?? null
  const autoOpen = holder?.miniWindow ?? true
  useEffect(() => {
    void computerMiniWindowViaHost({ op: 'holding', sessionId: holderId, autoOpen })
  }, [holderId, autoOpen])
  // 小窗口按了「回到会话」:主进程把这扇窗拿到前面,这里打开那个会话。
  useEffect(() => onComputerOpenSessionViaHost((sessionId) => {
    if (!openSessionAtHome(sessionId)) enterSessionInWorkbench(sessionId)
  }), [])
  if (!holder || !source) return null
  const text = holder.app ? t('computer.holding', { app: holder.app }) : t('computer.holdingAny')
  return (
    <>
    {canRunClientActions() ? (
      <IconButton
        icon={PictureInPicture2}
        size="sm"
        label={t('computer.miniToggle')}
        data-testid="computer-mini-toggle"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => void computerMiniWindowViaHost({ op: 'toggle' })}
      />
    ) : null}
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
    </>
  )
}
