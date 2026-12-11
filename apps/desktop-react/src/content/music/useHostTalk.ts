import { useCallback, useEffect, useRef, useState } from 'react'
import { useMutation } from '../../data/kernel'
import { musicTellOp } from '../../data/music-source'
import { useHostReply } from '../../data/music-talk'


export const ECHO_HOLD_MS = 6_000

export const REPLY_GIVE_UP_MS = 60_000

export interface HostTalk {
  text: string
  setText: (next: string) => void
  echo: string | null
  waiting: boolean
  typing: boolean
  sending: boolean
  error: string | undefined
  send: () => void
  pick: (words: string) => void
}

export function useHostTalk(): HostTalk {
  const [text, setText] = useState('')
  const [echo, setEcho] = useState<{ id: number; text: string } | null>(null)
  const [waiting, setWaiting] = useState<{ id: number; at: number } | null>(null)
  const seq = useRef(0)
  const tell = useMutation(musicTellOp)
  const repliedAt = useHostReply((state) => state.repliedAt)

  useEffect(() => {
    if (waiting && repliedAt > waiting.at) setWaiting(null)
  }, [repliedAt, waiting])

  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setWaiting((cur) => (cur?.id === waiting.id ? null : cur)), REPLY_GIVE_UP_MS)
    return () => clearTimeout(timer)
  }, [waiting])

  useEffect(() => {
    if (!echo) return
    const timer = setTimeout(() => setEcho((cur) => (cur?.id === echo.id ? null : cur)), ECHO_HOLD_MS)
    return () => clearTimeout(timer)
  }, [echo])

  const send = useCallback(() => {
    const words = text.trim()
    if (!words) return
    const id = ++seq.current
    setText('')
    setEcho({ id, text: words })
    setWaiting({ id, at: Date.now() })
    void musicTellOp.run({ text: words }).then((sent) => {
      if (sent) return
      setEcho((cur) => (cur?.id === id ? null : cur))
      setWaiting((cur) => (cur?.id === id ? null : cur))
      setText((cur) => (cur.trim() ? cur : words))
    })
  }, [text])

  const pick = useCallback((words: string) => setText(words), [])

  return {
    text,
    setText,
    echo: echo?.text ?? null,
    waiting: waiting !== null,
    typing: text.trim().length > 0,
    sending: tell.pending,
    error: tell.error,
    send,
    pick,
  }
}
