import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { assembleBackend, type Backend } from '../../../backend.js'
import { speechProbeExtension } from '../speech-probe-extension.js'

let root: string
const backends: Backend[] = []
beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-speech-probe-')) })
afterEach(async () => {
  for (const b of backends.splice(0)) await b.dispose()
  await fs.rm(root, { recursive: true, force: true })
})

describe('T15 清单 requires 对宿主 profile', () => {
  it('缺省档不激活、unmet 带原因;profile 给了 speechOutput 就激活', async () => {
    const plain = await assembleBackend({ storeRoot: path.join(root, 'plain'), extensions: [speechProbeExtension], defaults: { providerId: 'fake', modelId: 'fake-1' }, http: false })
    backends.push(plain)
    expect(plain.host.list()).toMatchObject([{ id: 'speech-probe', status: 'unmet', reason: '缺宿主能力:speechOutput' }])
    expect(() => plain.host.exportsOf('speech-probe')).toThrow(/没有激活/)
    const desktop = await assembleBackend({ storeRoot: path.join(root, 'desktop'), extensions: [speechProbeExtension], defaults: { providerId: 'fake', modelId: 'fake-1' }, http: false, profile: ['speechOutput'] })
    backends.push(desktop)
    expect(desktop.host.list()).toMatchObject([{ id: 'speech-probe', status: 'active', reason: null }])
    expect(desktop.host.exportsOf('speech-probe')).toEqual({ speaks: true })
  })
})
