import { describe, expect, expectTypeOf, it } from 'vitest'
import { MUTABLE_FIELDS, STAGES, STAGE_NAMES, type MutableKeys, type Patch, type TurnSetup, type RequestAfter, type Settle, type StageData, type TransformStage } from '../stages.js'

describe('阶段类型与表', () => {
  it('只 observe 的阶段没有可改字段,transform 在类型上就挂不上', () => {
    expectTypeOf<MutableKeys<RequestAfter>>().toEqualTypeOf<never>()
    expectTypeOf<MutableKeys<Settle>>().toEqualTypeOf<never>()
    expectTypeOf<TransformStage>().toEqualTypeOf<'settings' | 'memory' | 'turnSetup' | 'view' | 'request.before' | 'part.end' | 'toolCall.before' | 'toolCall.after'>()
    expectTypeOf<Patch<'turnSetup'>>().not.toHaveProperty('runId')
    expectTypeOf<Patch<'turnSetup'>>().toHaveProperty('reject')
  })

  it('STAGES 表、MUTABLE_FIELDS 表与阶段名一一对应;observe-only 的阶段可改字段为空', () => {
    expect(Object.keys(MUTABLE_FIELDS).sort()).toEqual([...STAGE_NAMES].sort())
    for (const stage of STAGE_NAMES) {
      const transformable = STAGES[stage].modes.includes('transform')
      expect(MUTABLE_FIELDS[stage].length > 0, stage).toBe(transformable)
    }
    expect([STAGES.settings.sync, STAGES.memory.sync]).toEqual([true, true])
    expect(STAGES['toolCall.before'].onFail).toBe('veto')
  })

  it('TurnSetup 的本轮覆盖三格与 askPolicy、reject、promptEphemeral 是它全部的可改字段', () => {
    expectTypeOf<MutableKeys<TurnSetup>>().toEqualTypeOf<'override' | 'askPolicy' | 'reject' | 'promptEphemeral'>()
    expectTypeOf<MutableKeys<StageData['settings']>>().toEqualTypeOf<'providerId' | 'modelId' | 'thinking' | 'executor' | 'systemPrompt' | 'flags' | 'tools'>()
    expectTypeOf<MutableKeys<StageData['memory']>>().toEqualTypeOf<'system' | 'turn'>()
  })
})
