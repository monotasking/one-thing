import { useCallback, useEffect, useRef, useState } from 'react'
import { ESC_STOP_WINDOW_MS } from '../components/motion'

export interface EscStop {
  armed: boolean
  tryStop: () => boolean
}

export function useEscStop(
  busy: boolean,
  onAbort: () => void,
): EscStop {
  const [armed, setArmed] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const disarm = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    setArmed(false)
  }, [])

  const arm = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    setArmed(true)
    timer.current = setTimeout(() => {
      timer.current = null
      setArmed(false)
    }, ESC_STOP_WINDOW_MS)
  }, [])

  useEffect(() => {
    if (!busy) disarm()
  }, [busy, disarm])

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  const tryStop = useCallback(() => {
    if (!busy) return false
    if (armed) {
      disarm()
      onAbort()
    } else {
      arm()
    }
    return true
  }, [busy, armed, arm, disarm, onAbort])

  return { armed, tryStop }
}
