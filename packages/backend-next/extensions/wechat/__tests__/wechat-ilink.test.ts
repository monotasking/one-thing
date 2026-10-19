import { describe, expect, it } from 'vitest'
import { ILINK_DEFAULT_BASE, ilinkBaseFrom, isFailure, isStale } from '../wechat-ilink.js'

describe('iLink 地址与回答', () => {
  it('改道只认 http://127.0.0.1:<端口>:认了就钉死;没设用官方基址;别的值(https、localhost、带路径、别的主机)忽略并标出来', () => {
    expect(ilinkBaseFrom('http://127.0.0.1:4567')).toEqual({ base: 'http://127.0.0.1:4567', pinned: true, ignored: false })
    expect(ilinkBaseFrom(undefined)).toEqual({ base: ILINK_DEFAULT_BASE, pinned: false, ignored: false })
    expect(ilinkBaseFrom('')).toEqual({ base: ILINK_DEFAULT_BASE, pinned: false, ignored: false })
    for (const value of ['https://127.0.0.1:4567', 'http://localhost:4567', 'http://127.0.0.1:4567/x', 'https://ilinkai.weixin.qq.com', 'http://10.0.0.1:80']) {
      expect(ilinkBaseFrom(value)).toEqual({ base: ILINK_DEFAULT_BASE, pinned: false, ignored: true })
    }
    expect(ILINK_DEFAULT_BASE).toBe('https://ilinkai.weixin.qq.com')
  })

  it('ret 或 errcode 是 -14 算登录过期;非 0 算失败;都没有算成', () => {
    const updates = (ret: number | null, errcode: number | null) => ({ ret, errcode, messages: [], cursor: null, longPollMs: null })
    expect(isStale(updates(-14, null))).toBe(true)
    expect(isStale(updates(0, -14))).toBe(true)
    expect(isFailure(updates(-1, null))).toBe(true)
    expect(isFailure(updates(0, 0))).toBe(false)
    expect(isFailure(updates(null, null))).toBe(false)
  })
})
