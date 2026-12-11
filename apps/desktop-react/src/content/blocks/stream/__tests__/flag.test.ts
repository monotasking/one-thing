import { afterEach, describe, expect, it, vi } from 'vitest'


const KEY = 'onething.blockStream'

async function load(value: string | null | (() => never)) {
  vi.resetModules()
  const getItem = typeof value === 'function' ? value : () => value
  vi.stubGlobal('localStorage', { getItem })
  return (await import('../flag')).BLOCK_STREAM
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe(`${KEY} 档位`, () => {
  it('没写过 = 开(默认走新路)', async () => {
    expect(await load(null)).toBe(true)
  })

  it('写了 off = 关(回滚口)', async () => {
    expect(await load('off')).toBe(false)
  })

  it('写了别的字 = 开 —— 只有 `off` 这一个词能关', async () => {
    expect(await load('yes')).toBe(true)
  })

  it('读存储抛异常 = 开,不是悄悄切回旧路', async () => {
    expect(
      await load(() => {
        throw new Error('SecurityError')
      }),
    ).toBe(true)
  })
})
