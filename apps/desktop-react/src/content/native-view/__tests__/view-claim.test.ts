import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  adoptViewClaim,
  isCurrentViewHolder,
  recordViewSnapshot,
  releaseViewClaim,
  resetViewClaims,
  viewClaimOf,
} from '../view-claim'

const A = Symbol('a')
const B = Symbol('b')


const frame = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20))

afterEach(() => {
  resetViewClaims()
})

describe('view-claim', () => {
  it('出厂:没被遮、没图;接手的是同一个对象,写了下一任读得到', () => {
    const first = adoptViewClaim('v1', A)
    expect(first).toMatchObject({ occluded: false, snapshot: null })
    first.occluded = true
    recordViewSnapshot('v1', 'data:image/png;base64,AA')
    expect(viewClaimOf('v1')).toMatchObject({ occluded: true, snapshot: 'data:image/png;base64,AA' })
    const second = adoptViewClaim('v1', A)
    expect(second).toBe(first)
  })

  it('换宿主:交出之后一帧内有人接手 → 不收回、账不销', async () => {
    const retract = vi.fn()
    const claim = adoptViewClaim('v1', A)
    claim.occluded = true
    releaseViewClaim('v1', A, retract)
    const next = adoptViewClaim('v1', B)
    await frame()
    await frame()
    expect(retract).not.toHaveBeenCalled()
    expect(next.occluded).toBe(true)
    expect(viewClaimOf('v1')).toBe(next)
  })

  it('真的走了:一帧内没人接手且遮着 → onGone 一次、带着「遮着」,账销掉', async () => {
    const retract = vi.fn()
    const claim = adoptViewClaim('v1', A)
    claim.occluded = true
    releaseViewClaim('v1', A, retract)
    expect(retract).not.toHaveBeenCalled()
    await frame()
    await frame()
    expect(retract).toHaveBeenCalledTimes(1)
    expect(retract.mock.calls[0][0]).toMatchObject({ occluded: true })
    expect(viewClaimOf('v1')).toBeUndefined()
  })

  it('没遮着就走 → onGone 照跑一次(那片地要藏),账上写的是「没遮」', async () => {
    const retract = vi.fn()
    adoptViewClaim('v1', A)
    releaseViewClaim('v1', A, retract)
    await frame()
    await frame()
    expect(retract).toHaveBeenCalledTimes(1)
    expect(retract.mock.calls[0][0]).toMatchObject({ occluded: false })
    expect(viewClaimOf('v1')).toBeUndefined()
  })

  it('销了账之后才到的图不记(不把一份销了的账又立起来)', async () => {
    adoptViewClaim('v1', A)
    releaseViewClaim('v1', A, () => {})
    await frame()
    await frame()
    recordViewSnapshot('v1', 'data:image/png;base64,AA')
    expect(viewClaimOf('v1')).toBeUndefined()
  })

  it('后接手的在最上面:旧的一任还没走,开口的也只有新的一任;新的走了旧的才回到最上面', () => {
    adoptViewClaim('v1', A)
    expect(isCurrentViewHolder('v1', A)).toBe(true)
    adoptViewClaim('v1', B)
    expect(isCurrentViewHolder('v1', A)).toBe(false)
    expect(isCurrentViewHolder('v1', B)).toBe(true)
    releaseViewClaim('v1', B, () => {})
    expect(isCurrentViewHolder('v1', A)).toBe(true)
    expect(isCurrentViewHolder('v1', B)).toBe(false)
  })

  it('多交一次不会把持有数减成负数(幂等)', async () => {
    const retract = vi.fn()
    const claim = adoptViewClaim('v1', A)
    claim.occluded = true
    releaseViewClaim('v1', A, retract)
    releaseViewClaim('v1', A, retract)
    await frame()
    await frame()
    expect(retract).toHaveBeenCalledTimes(1)
  })
})
