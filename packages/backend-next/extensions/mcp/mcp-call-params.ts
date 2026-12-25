import { parseArgs } from 'node:util'

type JsonSchema = Readonly<Record<string, unknown>>

const WHOLE_OBJECT = 'json'
const STDIN = '-'
const NESTED_LEVELS = 4
const TYPED_IN_TEXT: ReadonlySet<string | null> = new Set(['array', 'object', 'integer', 'number', 'boolean'])

export class McpParamsError extends Error {
  override readonly name = 'McpParamsError'
}

export function paramsOf(schema: JsonSchema, args: readonly string[], stdin: string): Record<string, unknown> {
  const properties = propertiesOf(schema)
  const names = [...new Set([...Object.keys(properties), WHOLE_OBJECT])]
  const { values } = parsed(joined(args, properties), names)
  const whole = (values[WHOLE_OBJECT] ?? []).map((text) => typedObject(objectOf(text === STDIN ? stdin : text), properties))
  const single = Object.entries(values).filter(([name]) => name !== WHOLE_OBJECT).map(([name, given]) => [name, valueOf(name, properties[name], given ?? [])])
  return Object.assign({}, ...whole, Object.fromEntries(single)) as Record<string, unknown>
}

export function paramLines(schema: JsonSchema): string {
  const required = Array.isArray(schema.required) ? schema.required as string[] : []
  return Object.entries(propertiesOf(schema)).map(([name, property]) => {
    const description = typeof property.description === 'string' ? `  ${property.description.replace(/\s+/g, ' ').trim()}` : ''
    return `  --${name} ${shapeOf(property)}${required.includes(name) ? '  (required)' : ''}${description}`
  }).join('\n')
}

export function exampleFlags(schema: JsonSchema): readonly string[] {
  const properties = Object.entries(propertiesOf(schema)).filter(([, property]) => exampleOf(property) !== null)
  const required = Array.isArray(schema.required) ? schema.required as string[] : []
  const needed = properties.filter(([name]) => required.includes(name))
  return (needed.length > 0 ? needed : properties.slice(0, 1)).map(([name, property]) => `--${name} ${exampleOf(property)}`)
}

function exampleOf(property: JsonSchema): string | null {
  if (Array.isArray(property.enum)) return JSON.stringify(property.enum[0])
  const kind = typeOf(property)
  if (kind === 'integer' || kind === 'number') return '1'
  if (kind === 'boolean') return 'true'
  if (kind === 'string') return '"text"'
  return kind === 'array' && isSchema(property.items) && typeOf(property.items) === 'string' ? 'a,b' : null
}

function parsed(args: string[], names: readonly string[]): { readonly values: Readonly<Record<string, string[] | undefined>> } {
  try {
    return parseArgs({ args, allowPositionals: false, options: Object.fromEntries(names.map((name) => [name, { type: 'string', multiple: true } as const])) }) as { values: Record<string, string[]> }
  } catch (err) {
    throw new McpParamsError(err instanceof Error ? err.message : String(err))
  }
}

function joined(args: readonly string[], properties: Readonly<Record<string, JsonSchema>>): string[] {
  const out: string[] = []
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    const name = arg.startsWith('--') ? arg.slice(2) : null
    const next = args[index + 1]
    if (name === null || arg.includes('=') || !(Object.hasOwn(properties, name) || name === WHOLE_OBJECT)) {
      out.push(arg)
      continue
    }
    if (typeOf(properties[name]) === 'boolean' && next !== 'true' && next !== 'false') {
      out.push(`${arg}=true`)
      continue
    }
    if (next === undefined) throw new McpParamsError(`${arg} needs a value`)
    out.push(`${arg}=${next}`)
    index += 1
  }
  return out
}

function valueOf(name: string, property: JsonSchema, given: readonly string[]): unknown {
  const last = given[given.length - 1]
  switch (typeOf(property)) {
    case 'string': return last
    case 'integer':
    case 'number': return last.trim() !== '' && Number.isFinite(Number(last)) ? Number(last) : last
    case 'boolean': return last === 'true' ? true : last === 'false' ? false : last
    case 'array': return given.flatMap((text) => arrayOf(name, property, text))
    case 'object': return jsonOf(`--${name}`, last)
    default: return loose(last)
  }
}

function arrayOf(name: string, property: JsonSchema, text: string): readonly unknown[] {
  if (text.trimStart().startsWith('[')) return jsonOf(`--${name}`, text) as unknown[]
  const items = isSchema(property.items) ? property.items : {}
  const kind = typeOf(items)
  if (kind === 'object' || kind === 'array') return [jsonOf(`--${name}`, text)]
  return text.split(',').map((part) => part.trim()).filter((part) => part !== '').map((part) => valueOf(name, items, [part]))
}

function typedObject(whole: object, properties: Readonly<Record<string, JsonSchema>>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(whole).map(([name, value]) => [name, typeof value === 'string' && Object.hasOwn(properties, name) && TYPED_IN_TEXT.has(typeOf(properties[name])) ? valueOf(name, properties[name], [value]) : value]))
}

function objectOf(text: string): object {
  const value = jsonOf('--json', text)
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new McpParamsError('--json must be a JSON object')
  return value
}

function jsonOf(from: string, text: string): unknown {
  try {
    return JSON.parse(text)
  } catch (err) {
    throw new McpParamsError(`${from} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`)
  }
}

function loose(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function shapeOf(property: JsonSchema): string {
  if (Array.isArray(property.enum)) return property.enum.join('|')
  const kind = typeOf(property)
  if (kind === 'integer' || kind === 'number') return 'N'
  if (kind === 'boolean') return 'true|false'
  if (kind === 'string') return 'TEXT'
  const items = isSchema(property.items) ? typeOf(property.items) : null
  if (items === 'string' || items === 'integer' || items === 'number') return 'a,b'
  return innerShapeOf(property, NESTED_LEVELS)
}

function innerShapeOf(schema: JsonSchema, levels: number): string {
  if (Array.isArray(schema.enum)) return schema.enum.map((value) => JSON.stringify(value)).join('|')
  const kind = typeOf(schema)
  if (kind === 'array') return isSchema(schema.items) && levels > 0 ? `[${innerShapeOf(schema.items, levels - 1)}]` : '[JSON]'
  if (kind !== 'object') return kind === null ? 'JSON' : shapeOf(schema)
  const properties = Object.entries(propertiesOf(schema))
  if (properties.length === 0 || levels === 0) return 'JSON'
  const required = Array.isArray(schema.required) ? schema.required as string[] : []
  return `{${properties.map(([name, property]) => `"${name}"${required.includes(name) ? '' : '?'}: ${innerShapeOf(property, levels - 1)}`).join(', ')}}`
}

function typeOf(property: JsonSchema | undefined): string | null {
  const declared = property?.type
  const kinds = (Array.isArray(declared) ? declared : [declared]).filter((kind): kind is string => typeof kind === 'string' && kind !== 'null')
  return kinds.length === 1 ? kinds[0] : null
}

function propertiesOf(schema: JsonSchema): Readonly<Record<string, JsonSchema>> {
  return isSchema(schema.properties) ? schema.properties as Readonly<Record<string, JsonSchema>> : {}
}

function isSchema(value: unknown): value is JsonSchema {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
