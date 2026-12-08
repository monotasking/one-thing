import { createContext, useContext } from 'react'

export const ComposerSessionContext = createContext<string>('')

export function useComposerSessionId(): string {
  return useContext(ComposerSessionContext)
}
