import type { ContractClient } from '@onething/client-next/client-next-client'
import { iconsActiveSchema, iconsContract, type IconsContract } from '@onething/contract/icons'
import type { IconPack } from '../icon-pack'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'

/**
 * 图标包的**新后端那一半**:拿 `icons.active`,再订 `icons.changed`。
 *
 * 它只做两件事:把「此刻生效的包」交出去、在包变了那拍再要一次。槽位怎么画、
 * 缺槽位落回谁,全在 `data/icon-pack-source.ts` 与 `content/FileGlyph.tsx`;
 * 这里不认识任何一个槽位名。
 *
 * 断了重连之后要补一次(`onReady` 的 `first: false`)—— 与主题颜色同一条判据:
 * 断线期间换过包的话,屏幕上的旧包就是一句过了时的话。
 */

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
      // 连不上、契约不认、后端还是旧的那些时刻:保持内置包。图标不是用户在等的东西。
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
