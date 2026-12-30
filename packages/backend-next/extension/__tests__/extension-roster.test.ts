import { describe, expect, it } from 'vitest'
import type { ExtensionManifest } from '@onething/contract/extension-manifest'
import type { Stage } from '@onething/contract/stages'
import type { ObserveFn, TransformFn } from '../extension-host.js'
import { StageRoster, type RosterMember } from '../extension-roster.js'

interface Member extends RosterMember { status: string }

const manifest = (id: string): ExtensionManifest => ({ id, name: id, version: '1', description: id })
const member = (id: string): Member => ({ definition: { manifest: manifest(id) }, status: 'active', transforms: new Map(), observes: new Map() })

function rosterOf(...ids: string[]) {
  const members = new Map(ids.map((id) => [id, member(id)]))
  const roster = new StageRoster<Member>((id) => members.get(id))
  roster.arrange(ids.map(manifest))
  return { members, roster, order: (stage: Stage) => roster.transforms(stage).map(({ id }) => id) }
}

const fn = (): TransformFn<Stage> => () => undefined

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
    for (const one of members.values()) roster.sign(one, one.observes as Map<Stage, ObserveFn<Stage>[]>, 'settle', () => undefined)
    const held = roster.observes('settle')
    members.get('a')!.status = 'inactive'
    roster.rewrite()
    expect(roster.observes('settle').map(({ id }) => id)).toEqual(['b'])
    expect(held.map(({ id }) => id)).toEqual(['a', 'b'])
    members.get('a')!.status = 'active'
    roster.arrange([manifest('b'), manifest('a')])
    expect(roster.observes('settle').map(({ id }) => id)).toEqual(['b', 'a'])
    expect(order('settle')).toEqual([])
  })
})
