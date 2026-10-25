import { describe, expect, it } from 'vitest'
import type { ApiKeyEntry, CredentialEntry } from '../credentials-entry.js'
import { CREDENTIAL_RETRY_AFTER_MS, cardsIn, rankedFor } from '../credentials-health.js'

const NOW = 10_000_000
const MINUTE = 60_000

const key = (id: string, extra: Partial<ApiKeyEntry> = {}): ApiKeyEntry => ({ id, providerId: 'acme', kind: 'apiKey', secret: `sk-${id}-0000`, addedAt: 1, ...extra })
const login = (id: string, signedIn: boolean): CredentialEntry => ({
  id, providerId: 'acme', kind: 'oauth', addedAt: 1, account: { subject: id }, registration: {},
  token: signedIn ? { accessToken: `at-${id}`, expiresAt: NOW + 60 * MINUTE, scopes: [] } : null,
})

describe('钥匙的好坏与先后', () => {
  it('rankedFor:没出过错的(与冷却到点的)按池子先后排最前,还在冷却的按回来的时刻排中间,无效与被封的排最后;停用的、没登着的登录与别家的不在里面', () => {
    const entries: CredentialEntry[] = [
      key('a'),
      key('b', { failure: { fault: 'quota', at: NOW - 10 * MINUTE } }),
      key('c', { failure: { fault: 'rate-limited', at: NOW - 30_000 } }),
      key('d', { failure: { fault: 'invalid', at: NOW - 2 * 60 * MINUTE } }),
      key('e'),
      key('f', { disabled: true }),
      login('g', false),
      key('h', { failure: { fault: 'quota', at: NOW - 2 * 60 * MINUTE } }),
      { ...key('i'), providerId: 'other' },
      login('j', true),
      key('k', { failure: { fault: 'forbidden', at: NOW - MINUTE } }),
    ]
    expect(rankedFor(entries, 'acme', NOW).map((entry) => entry.id)).toEqual(['a', 'e', 'h', 'j', 'c', 'b', 'd', 'k'])
    expect(rankedFor(entries, 'other', NOW).map((entry) => entry.id)).toEqual(['i'])
    expect(rankedFor(entries, 'nobody', NOW)).toEqual([])
  })

  it('回来的时刻:额度用完一小时、被限流一分钟,无效与被封不自己回来', () => {
    expect(CREDENTIAL_RETRY_AFTER_MS).toEqual({ quota: 60 * MINUTE, 'rate-limited': MINUTE, invalid: null, forbidden: null })
    const cooling = [key('q', { failure: { fault: 'quota', at: NOW } }), key('ok')]
    expect(rankedFor(cooling, 'acme', NOW + 60 * MINUTE - 1).map((entry) => entry.id)).toEqual(['ok', 'q'])
    expect(rankedFor(cooling, 'acme', NOW + 60 * MINUTE).map((entry) => entry.id)).toEqual(['q', 'ok'])
    const dead = [key('x', { failure: { fault: 'invalid', at: NOW } }), key('ok')]
    expect(rankedFor(dead, 'acme', NOW + 365 * 24 * 60 * MINUTE).map((entry) => entry.id)).toEqual(['ok', 'x'])
  })

  it('cardsIn:每家下一次先用的那一条 inUse 为真、别的为假;出过错的带 failure(原因、时刻、回来的时刻);密文卡不带这两格', () => {
    const entries: CredentialEntry[] = [
      key('a', { failure: { fault: 'quota', at: NOW - MINUTE } }),
      key('b'),
      key('c', { failure: { fault: 'invalid', at: NOW - MINUTE } }),
      { ...key('d'), providerId: 'other', disabled: true },
      { id: 's', kind: 'secret', owner: 'ext:im', name: 'token', secret: 'x', addedAt: 1 },
    ]
    const cards = cardsIn(entries, NOW)
    expect(cards.map((card) => [card.id, 'inUse' in card ? card.inUse : null])).toEqual([['a', false], ['b', true], ['c', false], ['d', false], ['s', null]])
    expect(cards.map((card) => ('failure' in card ? card.failure : null))).toEqual([
      { fault: 'quota', at: NOW - MINUTE, retryAt: NOW + 59 * MINUTE },
      null,
      { fault: 'invalid', at: NOW - MINUTE, retryAt: null },
      null,
      null,
    ])
    expect(JSON.stringify(cards)).not.toContain('sk-')
  })
})
