import { describe, expect, it } from 'vitest'
import { formatBytes, formatDuration, formatQuantity, parseQuantity } from '../quantity'

describe('数量:小写 k、大写 M,一位小数,整数不留 .0', () => {
  it.each([
    [999, '999'],
    [1_000, '1k'],
    [1_200, '1.2k'],
    [48_200, '48.2k'],
    [200_000, '200k'],
    [999_950, '1M'],
    [1_000_000, '1M'],
    [1_250_000, '1.3M'],
    [128_000_000, '128M'],
    [-1_200, '-1.2k'],
    [-999, '-999'],
  ])('%i → %s', (n, want) => {
    expect(formatQuantity(n)).toBe(want)
  })
})

describe('时间:只到 0.1s,永不写毫秒', () => {
  it.each([
    [0, '0.0s'],
    [339, '0.3s'],
    [4_160, '4.2s'],
    [59_950, '60.0s'],
    [60_000, '1m 00s'],
    [65_300, '1m 05s'],
    [Number.NaN, '0.0s'],
    [-1, '0.0s'],
  ])('%i ms → %s', (ms, want) => {
    expect(formatDuration(ms)).toBe(want)
  })
})

describe('parseQuantity —— formatQuantity 的反向', () => {
  it.each([
    ['200000', 200_000],
    ['200,000', 200_000],
    ['200k', 200_000],
    ['200K', 200_000],
    [' 1M ', 1_000_000],
    ['1m', 1_000_000],
    ['1.5M', 1_500_000],
    ['0.5k', 500],
    ['999', 999],
  ])('%s → %d', (raw, want) => {
    expect(parseQuantity(raw)).toBe(want)
  })

  it.each(['', 'abc', '200 tokens', '-1', '0', '0.0005k', '1e6', '1.2.3M', '200kb'])(
    '%s 认不出来 → null',
    (raw) => {
      expect(parseQuantity(raw)).toBeNull()
    },
  )

  it('formatQuantity 写出来的短写能一字不差解析回去(整千 / 整十万)', () => {
    for (const n of [1000, 200_000, 1_000_000, 1_500_000, 12_300]) {
      expect(parseQuantity(formatQuantity(n))).toBe(n)
    }
  })
})

describe('formatBytes', () => {
  it('字节数', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(1023)).toBe('1023 B')
    expect(formatBytes(1024)).toBe('1.0 KB')
    expect(formatBytes(1024 * 1024 * 3.5)).toBe('3.5 MB')
  })
})
