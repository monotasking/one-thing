import { describe, expect, it } from 'vitest'
import type { ExtensionManifest } from '@onething/contract/extension-manifest'
import type { Stage } from '@onething/contract/stages'
import { StageRoster, type RosterMember, type SignedTransform } from '../extension-roster.js'

interface Member extends RosterMember { status: string }

const manifest = (id: string): ExtensionManifest => ({ id, name: id, version: '1', description: id })
const member = (id: string): Member => ({ definition: { manifest: manifest(id) }, status: 'active', transforms: new Map(), observes: new Map(), answers: new Map() })

function rosterOf(...ids: string[]) {
  const members = new Map(ids.map((id) => [id, member(id)]))
  const roster = new StageRoster<Member>((id) => members.get(id))
  roster.arrange(ids.map(manifest))
  return { members, roster, order: (stage: Stage) => roster.transforms(stage, 'p').map(({ id }) => id) }
}

const fn = (): SignedTransform => ({ fn: () => undefined, options: {} })

describe('按时刻的名单', () => {
  it('登记即入、撤销即出,次序按座次不按登记先后', () => {
    const { members, roster, order } = rosterOf('a', 'b')
    roster.sign(members.get('b')!, members.get('b')!.transforms, 'view', fn())
    const off = roster.sign(members.get('a')!, members.get('a')!.transforms, 'view', fn())
    expect(order('view')).toEqual(['a', 'b'])
    expect(order('turnSetup')).toEqual([])
    off()
    off()
    expect(order('view')).toEqual(['b'])
  })

  it('没激活的不在名单上;停掉、换次序之后重写才生效,手里拿着的旧名单不变', () => {
    const { members, roster, order } = rosterOf('a', 'b')
    for (const one of members.values()) roster.sign(one, one.observes, 'settle', { fn: () => undefined, options: {} })
    const held = roster.observes('settle', 'p')
    members.get('a')!.status = 'inactive'
    roster.rewrite()
    expect(roster.observes('settle', 'p').map(({ id }) => id)).toEqual(['b'])
    expect(held.map(({ id }) => id)).toEqual(['a', 'b'])
    members.get('a')!.status = 'active'
    roster.arrange([manifest('b'), manifest('a')])
    expect(roster.observes('settle', 'p').map(({ id }) => id)).toEqual(['b', 'a'])
    expect(order('settle')).toEqual([])
  })

  it('写了服务商的只在用那家时在名单上;没写的一直在', () => {
    const { members, roster } = rosterOf('a', 'b')
    roster.sign(members.get('a')!, members.get('a')!.transforms, 'view', fn())
    expect(roster.asksProvider('view')).toBe(false)
    roster.sign(members.get('b')!, members.get('b')!.transforms, 'view', { ...fn(), options: { when: { provider: 'mine' } } })
    expect(roster.asksProvider('view')).toBe(true)
    expect(roster.transforms('view', 'other').map(({ id }) => id)).toEqual(['a'])
    expect(roster.transforms('view', 'mine').map(({ id }) => id)).toEqual(['a', 'b'])
  })

  it('谁来答:写了这家服务商的先,后启用的先', () => {
    const { members, roster } = rosterOf('own', 'mine-1', 'mine-2', 'last')
    const sign = (id: string, options: { when?: { provider: string } } = {}) => roster.sign(members.get(id)!, members.get(id)!.answers, 'compact', { fn: () => undefined, options })
    sign('own')
    sign('mine-1', { when: { provider: 'mine' } })
    sign('mine-2', { when: { provider: 'mine' } })
    sign('last')
    expect(roster.answers('compact', 'mine').map(({ id }) => id)).toEqual(['mine-2', 'mine-1', 'last', 'own'])
    expect(roster.answers('compact', 'other').map(({ id }) => id)).toEqual(['last', 'own'])
  })
})
