import { create } from 'zustand'

interface HostReplyState {
  readonly repliedAt: number
}

export const useHostReply = create<HostReplyState>()(() => ({ repliedAt: 0 }))

export function noteHostReplied(at: number = Date.now()): void {
  useHostReply.setState({ repliedAt: at })
}

export function resetHostReply(): void {
  useHostReply.setState({ repliedAt: 0 })
}
