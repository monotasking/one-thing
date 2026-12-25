
export type SettingsFieldKind = 'switch' | 'choice' | 'number' | 'text'

export interface SettingsFieldOption {
  readonly value: string
  readonly label: string
}

export interface SettingsFieldSpec {
  readonly key: string
  readonly kind: SettingsFieldKind
  readonly label: string
  readonly help?: string
  readonly options?: readonly SettingsFieldOption[]
  readonly min?: number
  readonly max?: number
  readonly integer?: boolean
  readonly unit?: string
}

export interface SettingsFieldWords {
  readonly label?: string
  readonly help?: string
  readonly unit?: string
  readonly option?: (value: string) => string | undefined
}

export interface SchemaProperty {
  readonly type?: unknown
  readonly enum?: unknown
  readonly oneOf?: unknown
  readonly minimum?: unknown
  readonly maximum?: unknown
  readonly title?: unknown
  readonly description?: unknown
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function enumOf(prop: SchemaProperty): Array<{ value: string; title?: string }> | undefined {
  if (Array.isArray(prop.enum) && prop.enum.every((one) => typeof one === 'string')) return (prop.enum as string[]).map((value) => ({ value }))
  if (Array.isArray(prop.oneOf) && prop.oneOf.length > 0 && prop.oneOf.every((one) => isRecord(one) && typeof one.const === 'string')) {
    return (prop.oneOf as Array<Record<string, unknown>>).map((one) => ({
      value: one.const as string,
      ...(typeof one.title === 'string' ? { title: one.title } : {}),
    }))
  }
  return undefined
}

function kindOf(prop: SchemaProperty): SettingsFieldKind | undefined {
  if (enumOf(prop)) return 'choice'
  if (prop.type === 'boolean') return 'switch'
  if (prop.type === 'integer' || prop.type === 'number') return 'number'
  if (prop.type === 'string') return 'text'
  return undefined
}

export function settingsFieldsOf(
  schema: Readonly<Record<string, unknown>>,
  words: (key: string, prop: SchemaProperty) => SettingsFieldWords,
  skip: readonly string[] = [],
): SettingsFieldSpec[] {
  const properties = isRecord(schema.properties) ? schema.properties : {}
  const fields: SettingsFieldSpec[] = []
  for (const [key, raw] of Object.entries(properties)) {
    if (skip.includes(key) || !isRecord(raw)) continue
    const prop = raw as SchemaProperty
    const kind = kindOf(prop)
    if (!kind) continue
    const said = words(key, prop)
    if (!said.label) continue
    const base = { key, kind, label: said.label, ...(said.help ? { help: said.help } : {}), ...(said.unit ? { unit: said.unit } : {}) }
    if (kind === 'choice') {
      const options = enumOf(prop)!.map((one) => ({ value: one.value, label: said.option?.(one.value) ?? one.title ?? one.value }))
      fields.push({ ...base, options })
    } else if (kind === 'number') {
      fields.push({
        ...base,
        ...(typeof prop.minimum === 'number' ? { min: prop.minimum } : {}),
        ...(typeof prop.maximum === 'number' ? { max: prop.maximum } : {}),
        integer: prop.type === 'integer',
      })
    } else {
      fields.push(base)
    }
  }
  return fields
}

export function parseFieldNumber(text: string, field: SettingsFieldSpec): number | undefined {
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  const value = Number(trimmed)
  if (!Number.isFinite(value)) return undefined
  if (field.integer && !Number.isInteger(value)) return undefined
  if (field.min !== undefined && value < field.min) return undefined
  if (field.max !== undefined && value > field.max) return undefined
  return value
}
