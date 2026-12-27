import { useEffect } from 'react'
import { PictureInPicture2, Square } from '../../components/icons'
import { computerHolderSource, useComputerHolder } from '../../data/computer-source'
import { useAsyncPending } from '../../data/kernel'
import { useT } from '../../i18n'
import { computerPanel } from '../../data/computer-panel'
import { ScreenPointerFeed } from '../../data/next/computer-pointer-next'
import { nextStream } from '../../data/next/next-stream'
import { computerPointerViaHost, setComputerStopHotkeyViaHost } from '../../platform/host'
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
  // 操控画面(12-27 起嵌在占着电脑的那个会话里):报谁占着、要不要自动打开;开合与「停 3 秒再收」由 data/computer-panel.ts 定。
  const holderId = holder?.sessionId ?? null
  const autoOpen = holder?.miniWindow ?? true
  useEffect(() => {
    computerPanel.holding(holderId, autoOpen)
  }, [holderId, autoOpen])
  // 真屏幕上也画 onething 的鼠标(第四期,设置里开着时):有人占着电脑的那一段跟着每一步交给主进程画,还掉就收起。
  const screenCursor = holding && holder?.screenCursor === true
  useEffect(() => {
    if (!screenCursor) return
    const feed = new ScreenPointerFeed({ stream: nextStream, send: (pointer) => void computerPointerViaHost(pointer) })
    feed.start()
    return () => feed.close()
  }, [screenCursor])
  if (!holder || !source) return null
  const text = holder.app ? t('computer.holding', { app: holder.app }) : t('computer.holdingAny')
  return (
    <>
    <IconButton
      icon={PictureInPicture2}
      size="sm"
      label={t('computer.miniToggle')}
      data-testid="computer-mini-toggle"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={() => {
        // 打开画面时把那个会话也打开:画面画在它里面。
        if (computerPanel.toggle() && !openSessionAtHome(holder.sessionId)) enterSessionInWorkbench(holder.sessionId)
      }}
    />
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
