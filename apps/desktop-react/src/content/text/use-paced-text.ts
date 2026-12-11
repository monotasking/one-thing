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

  useEffect(() => {
    if (enabled) return
    bufferRef.current?.dispose()
    bufferRef.current = null
  }, [enabled])

  useEffect(
    () => () => {
      bufferRef.current?.dispose()
    },
    [],
  )

  return enabled && buffer !== null ? paced : text
}
