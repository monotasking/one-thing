type StartNewSession = () => 'started' | 'needs-dir'

const hub: { start: StartNewSession | null } = { start: null }

export function provideNewSession(start: StartNewSession): () => void {
  hub.start = start
  return () => {
    if (hub.start === start) hub.start = null
  }
}

export const newSessionStarter = (): StartNewSession | null => hub.start
