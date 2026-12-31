import type { ContractClient } from '@onething/client-next/client-next-client'
import { externalContract, type ExternalCard, type ExternalContract, type ExternalListing } from '@onething/contract/external'
import { t } from '../../i18n'
import { notify } from '../../services/notify'
import { createMutation, createQuery, type Mutation, type Query } from '../kernel'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'

export type { ExternalCard, ExternalListing }

export interface ExternalSecretInput {
  readonly id: string
  readonly name: string
  readonly value: string | null
}

export interface ExternalPermit {
  readonly id: string
  readonly stages: ExternalCard['wantsToTakeOver']
  readonly replaces: readonly string[]
}

export interface NextExternalDeps {
  readonly external: () => Promise<ContractClient<ExternalContract>>
  readonly stream: () => Pick<NextStream, 'onSignal' | 'onReady'>
}

const DEFAULT_DEPS: NextExternalDeps = { external: () => nextApi(externalContract), stream: nextStream }

export function externalSecretKey(id: string, name: string): string {
  return `${id}\n${name}`
}

export class NextExternalBackend {
  readonly listing: Query<ExternalListing>
  readonly setEnabled: Mutation<{ readonly id: string; readonly enabled: boolean }, ExternalListing>
  readonly reload: Mutation<string, ExternalListing>
  readonly allowTakeover: Mutation<ExternalPermit, ExternalListing>
  readonly writeSecret: Mutation<ExternalSecretInput, ExternalListing>
  readonly #deps: NextExternalDeps
  #offs: Array<() => void> | undefined

  constructor(deps: NextExternalDeps = DEFAULT_DEPS) {
    this.#deps = deps
    this.listing = createQuery<ExternalListing>('external.next.listing', async () => {
      this.#listen()
      return (await deps.external()).queries.list({})
    })
    const take = (listing: ExternalListing): void => { this.listing.patch(() => listing) }
    const tell = (title: () => string) => (error: Error): void => {
      notify({ level: 'error', source: 'settings.external', title: title(), body: error.message, detail: error.message })
    }
    this.setEnabled = createMutation('external.next.setEnabled', {
      key: ({ id }) => id,
      run: async (input) => (await deps.external()).commands.setEnabled(input),
      onError: tell(() => t('extensions.saveFailed')),
      settle: take,
    })
    this.reload = createMutation('external.next.reload', {
      key: (id) => id,
      run: async (id) => (await deps.external()).commands.reload({ id }),
      onError: tell(() => t('external.reloadFailed')),
      settle: take,
    })
    this.allowTakeover = createMutation('external.next.allowTakeover', {
      key: ({ id }) => id,
      run: async ({ id, stages, replaces }) => (await deps.external()).commands.allowTakeover({ id, stages, replaces: [...replaces] }),
      onError: tell(() => t('extensions.saveFailed')),
      settle: take,
    })
    this.writeSecret = createMutation('external.next.writeSecret', {
      key: ({ id, name }) => externalSecretKey(id, name),
      run: async ({ id, name, value }) => {
        const { commands } = await deps.external()
        return value === null ? commands.clearSecret({ id, name }) : commands.setSecret({ id, name, value })
      },
      onError: tell(() => t('extensions.saveFailed')),
      settle: take,
    })
  }

  #listen(): void {
    if (this.#offs) return
    const stream = this.#deps.stream()
    this.#offs = [
      stream.onSignal('external.changed', () => this.listing.invalidate()),
      stream.onReady(({ first }) => {
        if (!first) this.listing.invalidate()
      }),
    ]
  }

  close(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
    this.listing.reset()
    this.setEnabled.reset()
    this.reload.reset()
    this.allowTakeover.reset()
    this.writeSecret.reset()
  }
}
