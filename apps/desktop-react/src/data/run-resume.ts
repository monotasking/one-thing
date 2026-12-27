import { useEffect } from 'react'
import { chooseBackend } from './backends'
import { createQuery, useQuery, type Query } from './kernel'
import { NextRunResume } from './next/run-resume-next'

export interface RunBooking {
  readonly sessionId: string
  readonly runId: string
  readonly at: number
}

export interface RunResumeBackend {
  readonly bookings: Query<readonly RunBooking[]>
  now(sessionIds: readonly string[]): Promise<void>
  book(sessionIds: readonly string[], at: number): Promise<void>
  cancel(sessionIds: readonly string[]): Promise<void>
}

const built: { current?: NextRunResume } = {}

const nextRunResume = (): RunResumeBackend => (built.current = new NextRunResume())

export function runResumeBackend(): RunResumeBackend | undefined {
  return chooseBackend({ next: nextRunResume })
}

const NONE: readonly RunBooking[] = []
const NO_BACKEND: Query<readonly RunBooking[]> = createQuery('runResume.none', async () => NONE)

export function useRunBookings(): readonly RunBooking[] {
  const query = runResumeBackend()?.bookings ?? NO_BACKEND
  const { data } = useQuery(query)
  useEffect(() => {
    void query.ensure()
  }, [query])
  return data ?? NONE
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    built.current?.close()
    built.current = undefined
  })
}
