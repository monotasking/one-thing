import { create } from 'zustand'

export interface LocateRequest {
  sessionId: string
  messageId: string
  token: number
}

export interface LocateMessageState {
  request: LocateRequest | null
  locateMessage: (sessionId: string, messageId: string) => void
  settleLocate: (token: number) => void
  reset: () => void
}

let nextToken = 0

export const useLocateMessage = create<LocateMessageState>()((set, get) => ({
  request: null,
  locateMessage: (sessionId, messageId) => {
    nextToken += 1
    set({ request: { sessionId, messageId, token: nextToken } })
  },
  settleLocate: (token) => {
    if (get().request?.token !== token) return
    set({ request: null })
  },
  reset: () => {
    nextToken = 0
    set({ request: null })
  },
}))

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    useLocateMessage.getState().reset()
  })
}
