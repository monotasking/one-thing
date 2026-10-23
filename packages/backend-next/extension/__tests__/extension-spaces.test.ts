import { describe, expect, it } from 'vitest'
import type { LogFields, Logger } from '@onething/backend-next/logging'
import { ExtensionSpaceScopes } from '../extension-spaces.js'

function recordingLogger(warnings: Array<{ msg: string; fields: LogFields | undefined }>): Logger {
  const noop = (): void => {}
  const logger: Logger = { debug: noop, info: noop, warn: (msg, fields) => { warnings.push({ msg, fields }) }, error: noop, child: () => logger }
  return logger
}

describe('ExtensionSpaceScopes', () => {
  it('each 对已经打开的每个空间当场跑一次(同步的登记当场生效),之后打开的空间也跑;关空间按登记的逆序跑那个空间的收尾,别的空间不动', async () => {
    const scopes = new ExtensionSpaceScopes({ log: recordingLogger([]) })
    await scopes.openSpace('default')
    await scopes.openSpace('work')
    const calls: string[] = []
    const subscription = scopes.each('ext-a', (spaceId, onDispose) => {
      calls.push(`enter ${spaceId}`)
      onDispose(() => { calls.push(`first ${spaceId}`) })
      onDispose(() => { calls.push(`second ${spaceId}`) })
    })
    expect(calls).toEqual(['enter default', 'enter work'])
    await subscription.settled
    await scopes.openSpace('later')
    await scopes.openSpace('later')
    expect(calls.slice(2)).toEqual(['enter later'])
    await scopes.closeSpace('work')
    expect(calls.slice(3)).toEqual(['second work', 'first work'])
    await scopes.closeSpace('work')
    expect(calls).toHaveLength(5)
  })

  it('off:这一份订阅在所有空间的收尾都跑掉,同步的收尾在 off 返回之前就跑了;之后打开的空间不再跑它;另一份订阅不受影响', async () => {
    const scopes = new ExtensionSpaceScopes({ log: recordingLogger([]) })
    await scopes.openSpace('default')
    await scopes.openSpace('work')
    const live = new Set<string>()
    const a = scopes.each('ext-a', (spaceId, onDispose) => {
      live.add(`a ${spaceId}`)
      onDispose(() => { live.delete(`a ${spaceId}`) })
    })
    scopes.each('ext-b', (spaceId, onDispose) => {
      live.add(`b ${spaceId}`)
      onDispose(() => { live.delete(`b ${spaceId}`) })
    })
    const offed = a.off()
    expect([...live].sort()).toEqual(['b default', 'b work'])
    await offed
    await scopes.openSpace('later')
    expect([...live].sort()).toEqual(['b default', 'b later', 'b work'])
  })

  it('订阅时对已开空间同步抛错:each 当场抛、订阅撤掉(已跑的空间收尾跑掉);新开空间时某一份订阅失败只记 warn,别的订阅照跑', async () => {
    const warnings: Array<{ msg: string; fields: LogFields | undefined }> = []
    const scopes = new ExtensionSpaceScopes({ log: recordingLogger(warnings) })
    await scopes.openSpace('default')
    await scopes.openSpace('work')
    const disposed: string[] = []
    expect(() => scopes.each('bad', (spaceId, onDispose) => {
      onDispose(() => { disposed.push(spaceId) })
      if (spaceId === 'work') throw new Error('撞名了')
    })).toThrow('撞名了')
    expect(disposed).toEqual(['default', 'work'])
    await scopes.openSpace('third')
    expect(disposed).toEqual(['default', 'work'])
    const entered: string[] = []
    scopes.each('flaky', async (spaceId) => {
      if (spaceId === 'fourth') throw new Error('连不上')
    })
    scopes.each('steady', (spaceId) => { entered.push(spaceId) })
    await scopes.openSpace('fourth')
    expect(entered).toEqual(['default', 'work', 'third', 'fourth'])
    expect(warnings).toEqual([{ msg: 'extension space visit failed', fields: expect.objectContaining({ ext: 'flaky', spaceId: 'fourth' }) }])
  })

  it('异步的登记还没做完空间就关了:之后才交来的收尾当场跑,不会留在已关的空间里;收尾抛错只记 warn', async () => {
    const warnings: Array<{ msg: string; fields: LogFields | undefined }> = []
    const scopes = new ExtensionSpaceScopes({ log: recordingLogger(warnings) })
    await scopes.openSpace('work')
    let release = (): void => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    const calls: string[] = []
    const subscription = scopes.each('slow', async (spaceId, onDispose) => {
      onDispose(() => { throw new Error('收尾炸了') })
      await gate
      calls.push('registered')
      onDispose(() => { calls.push('late dispose') })
    })
    await scopes.closeSpace('work')
    release()
    await subscription.settled
    expect(calls).toEqual(['registered', 'late dispose'])
    expect(warnings.map((warning) => warning.msg)).toEqual(['extension space dispose failed'])
  })

  it('storageGate:开着的空间放行,没开的与关了的答 SPACE_NOT_FOUND;关空间先拒新的读写,再等已经在跑的那几次做完才返回;钉住的门只认开它那一次,同一个 id 关了再开也不放行,不钉的照常放行', async () => {
    const scopes = new ExtensionSpaceScopes({ log: recordingLogger([]) })
    await scopes.openSpace('work')
    const loose = scopes.storageGate('work', false)
    const pinned = scopes.storageGate('work', true)
    expect(await pinned.run(async () => 'ok')).toBe('ok')
    await expect(scopes.storageGate('nowhere', false).run(async () => 'no')).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    let finish = (): void => {}
    const slow = loose.run(() => new Promise<string>((resolve) => { finish = () => { resolve('written') } }))
    let closed = false
    const closing = scopes.closeSpace('work').then(() => { closed = true })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(closed).toBe(false)
    await expect(loose.run(async () => 'late')).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    expect(() => { pinned.check() }).toThrow(expect.objectContaining({ code: 'SPACE_NOT_FOUND' }))
    finish()
    await closing
    expect([closed, await slow]).toEqual([true, 'written'])
    await scopes.openSpace('work')
    expect(await loose.run(async () => 'again')).toBe('again')
    await expect(pinned.run(async () => 'stale')).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
  })
})
