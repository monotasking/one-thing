/**
 * **缓冲器 → React**:读一段正在长的正文,交回「此刻该显示的正文前缀」。
 *
 * 三件事都在这一只 hook 里说清:
 *  ① 缓冲器是**每个段一份**的组件状态(`useRef`),只在 `enabled` 时创建 —— 历史
 *     消息走 `enabled=false`,连一个对象都不建;卸下来时定时器跟着走,不需要第二个
 *     `forget` 口。
 *  ② 开关由调用方给(`enabled`):动效档「无」/ `prefers-reduced-motion` 时
 *     调用方传 `false`,这里直接回原文,一个定时器都不起。
 *  ③ `useSyncExternalStore` 接缓冲器的快照,所以「放出一个字」= 一次重渲染,
 *     组件不需要自己排 rAF / interval。
 *
 * 注意 `arrive` 在渲染期被调用:它只写缓冲器自己的两个数(全文 / 游标),通知
 * 永远排在 rAF 里,不会在渲染中回调订阅者。
 */
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { PaceBuffer } from './pace-buffer'

const noopSubscribe = () => () => {}

export function usePacedText(text: string, enabled: boolean): string {
  const bufferRef = useRef<PaceBuffer | null>(null)
  if (enabled && bufferRef.current === null) bufferRef.current = new PaceBuffer()
  const buffer = bufferRef.current
  if (buffer !== null && enabled) {
    buffer.setEnabled(true)
    buffer.arrive(text)
  }

  const subscribe = useCallback(
    (listener: () => void) => {
      if (buffer === null) return noopSubscribe()
      return buffer.subscribe(listener)
    },
    [buffer],
  )
  const getSnapshot = useCallback(
    () => (buffer !== null ? buffer.getSnapshot() : text),
    [buffer, text],
  )
  const paced = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  // 关掉缓冲(动效档切到「无」/ 消息落定)时把这份状态整个丢掉。
  useEffect(() => {
    if (enabled) return
    bufferRef.current?.dispose()
    bufferRef.current = null
  }, [enabled])

  // 卸载:把这一份停下来。**不把 ref 置空** —— `<StrictMode>` 会清理完立刻重挂,
  // 置空之后同一棵树没有第二次渲染来重建它(见 `PaceBuffer.arrive` 那段注)。
  useEffect(
    () => () => {
      bufferRef.current?.dispose()
    },
    [],
  )

  return enabled && buffer !== null ? paced : text
}
