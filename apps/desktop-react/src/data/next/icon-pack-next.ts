import type { ContractClient } from '@onething/client-next/client-next-client'
import { iconsActiveSchema, iconsContract, type IconsContract } from '@onething/contract/icons'
import type { IconPack } from '../icon-pack'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'


export type NextIconPackFeed = Pick<NextStream, 'onSignal' | 'onReady'>

export interface NextIconPacksDeps {
  readonly icons: () => Promise<ContractClient<IconsContract>>
  readonly stream: () => NextIconPackFeed
}

const DEFAULT_DEPS: NextIconPacksDeps = {
  icons: () => nextApi(iconsContract),
  stream: () => nextStream(),
}

export class NextIconPacks {
  readonly #deps: NextIconPacksDeps
  #onPack: ((pack: IconPack | null) => void) | undefined
  #offs: Array<() => void> | undefined
  #generation = 0

  constructor(deps: NextIconPacksDeps = DEFAULT_DEPS) {
    this.#deps = deps
  }

  async start(onPack: (pack: IconPack | null) => void): Promise<() => void> {
    this.#onPack = onPack
    this.#listen()
    await this.refresh()
    return () => this.#close()
  }

  async refresh(): Promise<void> {
    const generation = ++this.#generation
    try {
      const active = await (await this.#deps.icons()).queries.active({})
      if (generation !== this.#generation) return
      this.#onPack?.(active.active)
    } catch {
    }
  }

  #listen(): void {
    if (this.#offs) return
    const stream = this.#deps.stream()
    this.#offs = [
      stream.onSignal('icons.changed', (payload) => {
        const parsed = iconsActiveSchema.safeParse(payload)
        if (parsed.success) this.#onPack?.(parsed.data.active)
      }),
      stream.onReady(({ first }) => {
        if (!first) void this.refresh()
      }),
    ]
  }

  #close(): void {
    this.#generation += 1
    for (const off of this.#offs?.splice(0) ?? []) off()
    this.#onPack = undefined
  }
}
