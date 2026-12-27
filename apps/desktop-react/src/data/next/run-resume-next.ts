import type { ContractClient } from '@onething/client-next/client-next-client'
import { runResumeContract, type RunResumeContract } from '@onething/contract/run-resume'
import { createQuery, type Query } from '../kernel'
import type { RunBooking, RunResumeBackend } from '../run-resume'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'

export interface NextRunResumeDeps {
  readonly resume: () => Promise<ContractClient<RunResumeContract>>
  readonly stream: () => Pick<NextStream, 'onSignal' | 'onReady'>
}

const DEFAULT_DEPS: NextRunResumeDeps = { resume: () => nextApi(runResumeContract), stream: nextStream }

export class NextRunResume implements RunResumeBackend {
  readonly #deps: NextRunResumeDeps
  readonly bookings: Query<readonly RunBooking[]>
  #offs: Array<() => void> | undefined

  constructor(deps: NextRunResumeDeps = DEFAULT_DEPS) {
    this.#deps = deps
    this.bookings = createQuery<readonly RunBooking[]>('runResume.next.list', async () => {
      this.#listen()
      return (await (await deps.resume()).queries.list({})).bookings
    })
  }

  async now(sessionIds: readonly string[]): Promise<void> {
    await (await this.#deps.resume()).commands.now({ sessionIds: [...sessionIds] })
  }

  async book(sessionIds: readonly string[], at: number): Promise<void> {
    await (await this.#deps.resume()).commands.book({ sessionIds: [...sessionIds], at })
    await this.bookings.refetch()
  }

  async cancel(sessionIds: readonly string[]): Promise<void> {
    await (await this.#deps.resume()).commands.cancel({ sessionIds: [...sessionIds] })
    await this.bookings.refetch()
  }

  close(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
  }

  #listen(): void {
    if (this.#offs) return
    const stream = this.#deps.stream()
    const again = () => this.bookings.invalidate()
    this.#offs = [
      stream.onSignal('run-resume.changed', again),
      stream.onReady(({ first }) => {
        if (!first) again()
      }),
    ]
  }
}
