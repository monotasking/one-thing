/**
 * **一节设置的 JSON Schema → 表单里该画的那几格**(S4-c,扩展详情页用;纯函数,无 React)。
 *
 * 新后端的 `settings.get` 交的是那一节的 JSON Schema(zod `toJSONSchema` 的输出:`properties` 里每个顶层键一格,带
 * `type` / `enum` / `minimum` / `maximum` / `default`,有的带 `title` / `description`)。表单**只画常用的几格**,技术参数走
 * 缺省值、不上屏 —— 判据是「这一格有没有一句给人看的名字」:
 *  · 字典里有 `extensionSetting.<节>.<键>`(内置扩展的那几格,中英成对),或
 *  · schema 那一格自带 `title`(装的扩展自己写的说明);
 * 两样都没有的一格就是技术参数,不画。名字从哪来由调用方的 `words` 说(它认识字典),这里只认 schema 的形。
 *
 * 认得的形四种:布尔 → 开关;字符串枚举(`enum`,或 `oneOf` 里一串 `const`)→ 选一个;数(`integer` / `number`)→ 数字框
 * (带上下限);字符串 → 文字框。对象、数组这类一格装一堆东西的不画(它们要自己的面,`extension-panels.tsx` 一行)。
 * `skip` 里的键不画(`enabled` 那一格在详情页顶上画成整只扩展的开关,不在表单里再出现一次)。
 */

export type SettingsFieldKind = 'switch' | 'choice' | 'number' | 'text'

export interface SettingsFieldOption {
  readonly value: string
  readonly label: string
}

export interface SettingsFieldSpec {
  readonly key: string
  readonly kind: SettingsFieldKind
  readonly label: string
  /** 这一格要给用户解释的一句,收进名字旁的「?」(10-26 文案规矩);缺席 = 不画「?」。 */
  readonly help?: string
  /** `choice` 的选项(按 schema 的顺序)。 */
  readonly options?: readonly SettingsFieldOption[]
  /** `number` 的上下限与是不是整数。 */
  readonly min?: number
  readonly max?: number
  readonly integer?: boolean
}

/** 一格的说法。`label` 缺席 = 这一格不画。 */
export interface SettingsFieldWords {
  readonly label?: string
  readonly help?: string
  /** 一个选项的说法;答 undefined 退回 schema 里那一项的 `title`,再退回值本身。 */
  readonly option?: (value: string) => string | undefined
}

/** schema 那一格的形(只认这里用到的几样)。 */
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

/** schema 那一格的字符串枚举(`enum`,或 `oneOf` 里一串带 `const` 的)。不是枚举答 undefined。 */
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
    const base = { key, kind, label: said.label, ...(said.help ? { help: said.help } : {}) }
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

/**
 * 数字框里打的字 → 要写回的数;不合(不是数、不是整数、出了上下限)答 undefined。空白也算不合 —— 想回到缺省值是另一件事,
 * 这张表单不做「清空」。
 */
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
