import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { capabilityExtension } from '../../capability/capability-extension.js'
import { agentExtension } from '../agent-extension.js'

let world: World
beforeEach(async () => { world = await buildWorld({ extensions: [agentExtension, capabilityExtension] }) })
afterEach(async () => { await world.dispose() })

describe('OCR 工具只在模型没有视觉时出现', () => {
  it('fake-1 没有视觉 → coding 工具面有 ocr;fake-counted 有视觉 → 没有 ocr', async () => {
    const noVision = await world.sessions.create({ workdir: world.workdir })
    expect(noVision.task().settings.tools).toEqual(expect.arrayContaining(['web_search', 'web_fetch', 'ocr']))

    const vision = await world.sessions.create({ workdir: world.workdir, settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    expect(vision.task().settings.tools).toEqual(expect.arrayContaining(['web_search', 'web_fetch']))
    expect(vision.task().settings.tools).not.toContain('ocr')
  })
})
