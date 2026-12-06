import type { ToolSpec } from '@onething/contract/stages'
import type { ExtensionTexts, TextValues } from '@onething/backend-next/extension'
import type { Tool } from './toolkit-tool.js'

export interface ToolWords {
  readonly description: string
  readonly usage: string | undefined
  readonly inputSchema: Record<string, unknown>
}

const DESCRIPTION_SECTION = 'description'
const USAGE_SECTION = 'usage'
const PARAM_SECTION_PREFIX = 'param '
const RESULT_SECTION_PREFIX = 'result '

export function toolWords(tool: Tool, texts: ExtensionTexts | null): ToolWords {
  if (tool.textFile === null) {
    if (tool.description === null) throw new Error(`工具 ${tool.id} 既没写 description,也没指 textFile`)
    return { description: tool.description, usage: tool.usage, inputSchema: tool.inputSchema }
  }
  const file = tool.textFile
  if (tool.description !== null || tool.usage !== undefined) throw new Error(`工具 ${tool.id} 的文字在 ${file},类里不许再写 description / usage`)
  const source = textsOf(tool, texts)
  const keys = source.sectionKeys(file)
  const stray = keys.filter((key) => key !== DESCRIPTION_SECTION && key !== USAGE_SECTION && !key.startsWith(PARAM_SECTION_PREFIX) && !key.startsWith(RESULT_SECTION_PREFIX))
  if (stray.length > 0) throw new Error(`工具文字文件 ${file} 里有认不出的节:${stray.map((key) => `「# ${key}」`).join('、')};只认 description、usage、param <参数名>、result <名字>`)
  const section = (key: string): string => source.section(file, key, tool.textValues)
  const params = keys.filter((key) => key.startsWith(PARAM_SECTION_PREFIX))
  return {
    description: section(DESCRIPTION_SECTION),
    usage: keys.includes(USAGE_SECTION) ? section(USAGE_SECTION) : undefined,
    inputSchema: params.length === 0 ? tool.inputSchema : withParamDescriptions(tool, file, new Map(params.map((key) => [key.slice(PARAM_SECTION_PREFIX.length), section(key)]))),
  }
}

export function toolSpec(tool: Tool, texts: ExtensionTexts | null): Omit<ToolSpec, 'origin'> {
  const words = toolWords(tool, texts)
  return { name: tool.id, description: words.description, inputSchema: words.inputSchema }
}

export function toolResultText(tool: Tool, texts: ExtensionTexts | null, key: string, values?: TextValues): string {
  if (tool.textFile === null) throw new Error(`工具 ${tool.id} 没指 textFile,没有 ${key} 这一节可读`)
  if (!key.startsWith(RESULT_SECTION_PREFIX)) throw new Error(`工具 ${tool.id} 跑的时候只读「# result <名字>」那几节,不读「# ${key}」`)
  return textsOf(tool, texts).section(tool.textFile, key, values)
}

function textsOf(tool: Tool, texts: ExtensionTexts | null): ExtensionTexts {
  if (texts === null) throw new Error(`工具 ${tool.id} 的文字在 ${tool.textFile},登记它的人没给文字文件`)
  return texts
}

function withParamDescriptions(tool: Tool, file: string, descriptions: ReadonlyMap<string, string>): Record<string, unknown> {
  const properties = (tool.inputSchema.properties ?? {}) as Record<string, Record<string, unknown>>
  const merged = { ...properties }
  for (const [name, description] of descriptions) {
    const property = properties[name]
    if (property === undefined) throw new Error(`工具文字文件 ${file} 写了「# param ${name}」,工具 ${tool.id} 的参数里没有 ${name}`)
    if (Object.hasOwn(property, 'description')) throw new Error(`工具 ${tool.id} 的参数 ${name} 在 schema 里已有 description,又在 ${file} 里写了一遍`)
    merged[name] = { ...property, description }
  }
  return { ...tool.inputSchema, properties: merged }
}
