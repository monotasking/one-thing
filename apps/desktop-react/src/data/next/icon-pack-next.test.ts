import { describe, expect, it, vi } from 'vitest'
import type { ContractClient } from '@onething/client-next/client-next-client'
import type { IconsContract } from '@onething/contract/icons'
import { NextIconPacks } from './icon-pack-next'

const SRC = 'data:image/svg+xml;base64,PHN2Zy8+'
const ACTIVE = {
  active: { id: 'demo', name: '演示', revision: 'r1', slots: { folder: { kind: 'mask' as const, src: SRC } } },
  requested: 'demo',
  missing: false,
}

function fake() {
  const signal = new Map<string, (payload: unknown) => void>()
  const readies: Array<(info: { first: boolean }) => void> = []
  const queries = { active: vi.fn(async () => ACTIVE), list: vi.fn(async () => ({ packs: [] })) }
  const commands = { select: vi.fn(async () => ACTIVE) }
  return {
    icons: async () => ({ queries, commands } as unknown as ContractClient<IconsContract>),
    stream: () => ({
      onSignal: (name: string, listener: (payload: unknown) => void) => {
        signal.set(name, listener)
        return () => signal.delete(name)
      },
      onReady: (listener: (info: { first: boolean }) => void) => {
        readies.push(listener)
        return () => {}
      },
    }),
    signal,
    readies,
    queries,
  }
}

describe('图标包的新后端那一半', () => {
  it('start 拉一次 active;icons.changed 推来的包直接交出去;重连(first:false)再拉一次', async () => {
    const f = fake()
    const packs: unknown[] = []
    const api = new NextIconPacks({ icons: f.icons, stream: f.stream })
    const off = await api.start((pack) => packs.push(pack))
    expect(packs.at(-1)).toEqual(ACTIVE.active)
    expect(f.queries.active).toHaveBeenCalledTimes(1)

    f.signal.get('icons.changed')?.(ACTIVE)
    expect(packs.at(-1)).toEqual(ACTIVE.active)
    f.readies.at(-1)?.({ first: true })
    await Promise.resolve()
    expect(f.queries.active).toHaveBeenCalledTimes(1)
    f.readies.at(-1)?.({ first: false })
    await vi.waitFor(() => expect(f.queries.active).toHaveBeenCalledTimes(2))
    off()
  })

  it('拿不到 active 时保持安静,一个包都不交(调用方留在内置包)', async () => {
    const f = fake()
    f.queries.active.mockRejectedValueOnce(new Error('offline'))
    const packs: unknown[] = []
    const api = new NextIconPacks({ icons: f.icons, stream: f.stream })
    await api.start((pack) => packs.push(pack))
    expect(packs).toEqual([])
  })
})
