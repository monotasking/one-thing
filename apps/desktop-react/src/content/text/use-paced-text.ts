import { useEffect, useRef, useSyncExternalStore } from 'react'
import { PaceBuffer } from './pace-buffer'

export interface PacedTextOptions {
  enabled: boolean
  closed?: boolean
  fromStart?: boolean
  markdown?: boolean
  id?: string
}

export interface PacedText {
  text: string
  caughtUp: boolean
}

const subscribeToNothing = () => () => {}
const alwaysCaughtUp = () => true

export function usePacedText(text: string, options: PacedTextOptions): PacedText {
  const { enabled, closed = false, fromStart = false, markdown = true, id = '' } = options
  const held = useRef<{ id: string; buffer: PaceBuffer } | null>(null)
  if (enabled && held.current?.id !== id) {
    held.current?.buffer.dispose()
    held.current = { id, buffer: new PaceBuffer({ fromStart, markdown }) }
  }
  const buffer = enabled ? held.current!.buffer : null
  if (buffer !== null) {
    buffer.setEnabled(true)
    buffer.arrive(text, closed)
  }

  const subscribe = buffer?.subscribe ?? subscribeToNothing
  const getText = buffer?.getSnapshot ?? (() => text)
  const getCaughtUp = buffer?.caughtUp ?? alwaysCaughtUp
  const paced = useSyncExternalStore(subscribe, getText, getText)
  const caughtUp = useSyncExternalStore(subscribe, getCaughtUp, getCaughtUp)

  useEffect(() => {
    if (enabled) return
    held.current?.buffer.dispose()
    held.current = null
  }, [enabled])

  useEffect(
    () => () => {
      held.current?.buffer.dispose()
    },
    [],
  )

  return { text: paced, caughtUp }
}
