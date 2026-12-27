export type FollowMode = 'pinned' | 'browsing'

export type FollowUnseen = 'none' | 'sent' | 'reply'

export interface FollowState {
  mode: FollowMode
  unseen: FollowUnseen
  far: boolean
}

export type FollowEvent =
  | { type: 'enter' }
  | { type: 'scrolled'; gap: number; view: number }
  | { type: 'grew' }
  | { type: 'sent' }
  | { type: 'reply' }
  | { type: 'jumpToBottom' }

export type FollowFace = 'far' | 'sent' | 'reply' | 'streaming'

export const AT_BOTTOM_EPS = 2

export const FAR_VIEW_SHARE = 0.5

export const FOLLOW_PINNED: FollowState = { mode: 'pinned', unseen: 'none', far: false }

function browsing(unseen: FollowUnseen, far: boolean): FollowState {
  return { mode: 'browsing', unseen, far }
}

export function reduceFollow(state: FollowState, event: FollowEvent): FollowState {
  switch (event.type) {
    case 'enter':
      return FOLLOW_PINNED

    case 'scrolled': {
      if (event.gap <= AT_BOTTOM_EPS) return state.mode === 'pinned' ? state : FOLLOW_PINNED
      const far = event.gap > event.view * FAR_VIEW_SHARE
      if (state.mode === 'pinned') return browsing('none', far)
      return state.far === far ? state : browsing(state.unseen, far)
    }

    case 'grew': {
      if (state.mode === 'pinned' || state.unseen !== 'none') return state
      return browsing('reply', state.far)
    }

    case 'sent': {
      if (state.mode === 'pinned') return state
      return state.unseen === 'sent' ? state : browsing('sent', state.far)
    }

    case 'reply': {
      if (state.mode === 'pinned' || state.unseen === 'reply') return state
      return browsing('reply', state.far)
    }

    case 'jumpToBottom':
      return FOLLOW_PINNED
  }
}

export function followShouldStick(state: FollowState): boolean {
  return state.mode === 'pinned'
}

export function followFace(state: FollowState, streaming: boolean): FollowFace | undefined {
  if (state.mode === 'pinned') return undefined
  if (streaming) return 'streaming'
  if (state.unseen !== 'none') return state.unseen
  return state.far ? 'far' : undefined
}
