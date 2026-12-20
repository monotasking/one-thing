import { memo, createContext, useContext, type AnimationEvent, type ReactNode } from 'react'
import { tokenizeWords } from '../../text/word-tokens'
import s from './InlineRun.module.css'

const RevealContext = createContext(false)

export function StreamingReveal({ active, children }: { active: boolean; children: ReactNode }) {
  return <RevealContext.Provider value={active}>{children}</RevealContext.Provider>
}

export function useStreamingReveal(): boolean {
  return useContext(RevealContext)
}

export const StreamingWords = memo(function StreamingWords({ text }: { text: string }) {
  const tokens = tokenizeWords(text)
  return (
    <>
      {tokens.map((token) => (
        <span key={token.start} className={s.word} onAnimationEnd={dropAnimation}>
          {token.text}
        </span>
      ))}
    </>
  )
})

export const revealWordClass = s.word!

export function dropAnimation(event: AnimationEvent<HTMLElement>) {
  if (event.target !== event.currentTarget) return
  event.currentTarget.classList.remove(s.word)
}
