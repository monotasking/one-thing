export type FollowMode = 'pinned' | 'browsing'

export type FollowUnseen = 'none' | 'sent' | 'reply'

export interface FollowState {
  mode: FollowMode
  unseen: FollowUnseen
}

export type FollowEvent =
  | { type: 'enter' }
  | { type: 'scrolled'; gap: number }
  | { type: 'grew' }
  | { type: 'sent' }
  | { type: 'reply' }
  | { type: 'jumpToBottom' }

export const AT_BOTTOM_EPS = 2

export const FOLLOW_PINNED: FollowState = { mode: 'pinned', unseen: 'none' }

const BROWSING_CLEAN: FollowState = { mode: 'browsing', unseen: 'none' }

export function reduceFollow(state: FollowState, event: FollowEvent): FollowState {
  switch (event.type) {
    case 'enter':
      return state.mode === 'pinned' && state.unseen === 'none' ? state : FOLLOW_PINNED

    case 'scrolled': {
      const atBottom = event.gap <= AT_BOTTOM_EPS
      if (atBottom) return state.mode === 'pinned' && state.unseen === 'none' ? state : FOLLOW_PINNED
      return state.mode === 'browsing' ? state : BROWSING_CLEAN
    }

    case 'grew': {
      if (state.mode === 'pinned') return state
      if (state.unseen === 'sent') return state
      return state.unseen === 'reply' ? state : { mode: 'browsing', unseen: 'reply' }
    }

    case 'sent': {
      if (state.mode === 'pinned') return state
      return state.unseen === 'sent' ? state : { mode: 'browsing', unseen: 'sent' }
    }

    case 'reply': {
      if (state.mode === 'pinned') return state
      return state.unseen === 'reply' ? state : { mode: 'browsing', unseen: 'reply' }
    }

    case 'jumpToBottom':
      return state.mode === 'pinned' && state.unseen === 'none' ? state : FOLLOW_PINNED
  }
}

export function followShouldStick(state: FollowState): boolean {
  return state.mode === 'pinned'
}

export function followPillVisible(state: FollowState): boolean {
  return state.mode === 'browsing'
}
