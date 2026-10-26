import { describe, expect, it } from 'vitest'
import { parseFieldNumber, settingsFieldsOf, type SettingsFieldWords } from '../settings-schema-fields'

/**
 * 按说明画的表单:schema → 该画的那几格(S4-c)。判据是「这一格有没有一句给人看的名字」,没有的就是技术参数、不画。
 *
 * 反证(拆掉即红,10-25 逐条试过):不认 `skip` → `enabled` 进了表单;没有名字的格照画 →「技术参数不画」红;
 * `oneOf` 一串 `const` 不认作枚举 →「选一个」红。
 */

const schema = {
  type: 'object',
  properties: {
    enabled: { type: 'boolean', default: true },
    maxChars: { type: 'integer', minimum: 4, maximum: 80, default: 24 },
    target: { type: 'string', minLength: 1, default: 'en' },
    threshold: { type: 'number', minimum: 0.5, maximum: 0.9 },
    strategy: { type: 'object', properties: {} },
    tools: { type: 'array', items: { type: 'string' } },
    endpoint: { type: 'string', enum: ['cn', 'global', 'coding'] },
    tier: { oneOf: [{ const: 'a', title: '甲' }, { const: 'b' }] },
    wake: { type: 'boolean', title: 'Wake the lead', description: 'Off by default.' },
  },
}

const LABELS: Record<string, string> = { enabled: '开', maxChars: '最长', target: '译成', strategy: '策略', tools: '工具', endpoint: '在哪开的', tier: '档' }

function words(key: string, prop: { title?: unknown; description?: unknown }): SettingsFieldWords {
  if (LABELS[key]) return { label: LABELS[key], option: (value) => (value === 'cn' ? '国内版' : undefined) }
  if (typeof prop.title === 'string') return { label: prop.title, ...(typeof prop.description === 'string' ? { help: prop.description } : {}) }
  return {}
}

describe('settingsFieldsOf', () => {
  it('只画有名字、认得出形的格;skip 里的不画;对象与数组不画', () => {
    const fields = settingsFieldsOf(schema, words, ['enabled'])
    expect(fields.map((field) => [field.key, field.kind])).toEqual([
      ['maxChars', 'number'],
      ['target', 'text'],
      ['endpoint', 'choice'],
      ['tier', 'choice'],
      ['wake', 'switch'],
    ])
    expect(fields[0]).toMatchObject({ min: 4, max: 80, integer: true })
    expect(fields.find((field) => field.key === 'endpoint')?.options).toEqual([
      { value: 'cn', label: '国内版' },
      { value: 'global', label: 'global' },
      { value: 'coding', label: 'coding' },
    ])
    expect(fields.find((field) => field.key === 'tier')?.options).toEqual([{ value: 'a', label: '甲' }, { value: 'b', label: 'b' }])
    expect(fields.find((field) => field.key === 'wake')).toMatchObject({ label: 'Wake the lead', help: 'Off by default.' })
  })

  it('没有 properties 的 schema 答空表', () => {
    expect(settingsFieldsOf({ type: 'object' }, words)).toEqual([])
  })
})

describe('parseFieldNumber', () => {
  const field = { key: 'maxChars', kind: 'number' as const, label: 'x', min: 4, max: 80, integer: true }
  it('合范围的整数才收;空白、非数、小数、出界都不收', () => {
    expect(parseFieldNumber(' 30 ', field)).toBe(30)
    expect(parseFieldNumber('', field)).toBeUndefined()
    expect(parseFieldNumber('abc', field)).toBeUndefined()
    expect(parseFieldNumber('4.5', field)).toBeUndefined()
    expect(parseFieldNumber('3', field)).toBeUndefined()
    expect(parseFieldNumber('81', field)).toBeUndefined()
    expect(parseFieldNumber('0.7', { ...field, integer: false, min: 0.5, max: 0.9 })).toBe(0.7)
  })
})
