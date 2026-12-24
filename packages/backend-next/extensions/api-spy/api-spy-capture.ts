import type {
  ApiSpyBlock, ApiSpyCapture, ApiSpyCaptureSummary, ApiSpyMessage, ApiSpyProtocol, ApiSpyTool,
} from '@onething/contract/api-spy'

/** 一格文本最多记这么多字符;系统提示词与工具描述是给眼睛看的,超出的部分截断并注明。 */
const MAX_TEXT_CHARS = 120_000

/** 原始 JSON 最多记这么多字符(一张内联图片就能顶到很大,别把内存吃光)。 */
const MAX_RAW_CHARS = 400_000

export interface CaptureInput {
  readonly id: string
  readonly at: number
  readonly protocol: ApiSpyProtocol
  readonly body: Record<string, unknown>
  readonly raw: string
  readonly headers: Record<string, string>
}

export function captureOf(input: CaptureInput): ApiSpyCapture {
  const { body } = input
  const messages = input.protocol === 'openai-chat' ? openAiMessages(body.messages) : anthropicMessages(body.messages)
  const system = input.protocol === 'openai-chat' ? openAiSystem(body.messages) : anthropicSystem(body.system)
  const tools = input.protocol === 'openai-chat' ? openAiTools(body) : anthropicTools(body.tools)
  const model = typeof body.model === 'string' && body.model.trim() !== '' ? body.model : '(未指定)'
  const truncated = input.raw.length > MAX_RAW_CHARS
  const raw = truncated
    ? `${input.raw.slice(0, MAX_RAW_CHARS)}\n…(原始请求太长,只留了前 ${MAX_RAW_CHARS} 个字符;原长 ${input.raw.length})`
    : input.raw
  const systemText = clip(system)
  return {
    id: input.id,
    at: input.at,
    protocol: input.protocol,
    model,
    stream: body.stream === true,
    messageCount: messages.length,
    toolCount: tools.length,
    systemChars: system.length,
    systemPreview: preview(systemText),
    system: systemText,
    tools,
    messages,
    headers: input.headers,
    requestBytes: byteLength(input.raw),
    raw,
    rawTruncated: truncated,
  }
}

export function summaryOf(capture: ApiSpyCapture): ApiSpyCaptureSummary {
  return {
    id: capture.id,
    at: capture.at,
    protocol: capture.protocol,
    model: capture.model,
    stream: capture.stream,
    messageCount: capture.messageCount,
    toolCount: capture.toolCount,
    systemChars: capture.systemChars,
    systemPreview: capture.systemPreview,
  }
}

/** 环形表:新的在前,超过上限挤掉最旧的;变了通知订阅者(落盘用)。 */
export class CaptureStore {
  private items: ApiSpyCapture[] = []
  private limit: number
  private readonly listeners = new Set<() => void>()

  constructor(limit = 30) {
    this.limit = positive(limit)
  }

  /** 从盘上恢复(启动时一次);不通知 —— 落盘器还没挂上。 */
  load(captures: readonly ApiSpyCapture[]): void {
    this.items = [...captures]
    this.trim()
  }

  setLimit(limit: number): void {
    const before = this.items.length
    this.limit = positive(limit)
    this.trim()
    if (this.items.length !== before) this.notify()
  }

  add(capture: ApiSpyCapture): void {
    this.items.unshift(capture)
    this.trim()
    this.notify()
  }

  clear(): number {
    const cleared = this.items.length
    this.items = []
    if (cleared > 0) this.notify()
    return cleared
  }

  size(): number {
    return this.items.length
  }

  summaries(): ApiSpyCaptureSummary[] {
    return this.items.map(summaryOf)
  }

  all(): readonly ApiSpyCapture[] {
    return this.items
  }

  get(id: string): ApiSpyCapture | undefined {
    return this.items.find((capture) => capture.id === id)
  }

  /** 任何变化(加一条、清空、上限缩小挤掉了几条)。答退订。 */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private notify(): void {
    for (const listener of this.listeners) listener()
  }

  private trim(): void {
    if (this.items.length > this.limit) this.items.length = this.limit
  }
}

/* ── OpenAI Chat Completions ─────────────────────────────────────────── */

function openAiSystem(messages: unknown): string {
  if (!Array.isArray(messages)) return ''
  return messages
    .filter((message): message is Record<string, unknown> => isRecord(message) && (message.role === 'system' || message.role === 'developer'))
    .map((message) => contentText(message.content))
    .filter((text) => text !== '')
    .join('\n\n')
}

function openAiMessages(messages: unknown): ApiSpyMessage[] {
  if (!Array.isArray(messages)) return []
  return messages.map((message) => {
    if (!isRecord(message)) return { role: 'unknown', blocks: [otherBlock(message)] }
    const role = typeof message.role === 'string' ? message.role : 'unknown'
    const blocks: ApiSpyBlock[] = []
    if (role === 'tool' || role === 'function') {
      blocks.push(toolResultBlock({
        id: typeof message.tool_call_id === 'string' ? message.tool_call_id : null,
        name: typeof message.name === 'string' ? message.name : null,
        content: message.content,
        isError: false,
      }))
    } else {
      blocks.push(...contentBlocks(message.content))
    }
    if (Array.isArray(message.tool_calls)) {
      for (const call of message.tool_calls) {
        if (!isRecord(call)) { blocks.push(otherBlock(call)); continue }
        const fn = isRecord(call.function) ? call.function : {}
        blocks.push({
          kind: 'tool_use',
          text: null,
          name: typeof fn.name === 'string' ? fn.name : null,
          id: typeof call.id === 'string' ? call.id : null,
          detail: null,
          json: parseArguments(fn.arguments),
        })
      }
    }
    return { role, blocks }
  })
}

function openAiTools(body: Record<string, unknown>): ApiSpyTool[] {
  const listed: ApiSpyTool[] = []
  if (Array.isArray(body.tools)) {
    for (const tool of body.tools) {
      if (!isRecord(tool)) continue
      const fn = isRecord(tool.function) ? tool.function : tool
      const name = typeof fn.name === 'string' ? fn.name : null
      if (name === null) continue
      listed.push({
        name,
        description: typeof fn.description === 'string' ? clip(fn.description) : '',
        inputSchema: fn.parameters ?? fn.input_schema ?? null,
      })
    }
  }
  if (Array.isArray(body.functions)) {
    for (const fn of body.functions) {
      if (!isRecord(fn) || typeof fn.name !== 'string') continue
      listed.push({
        name: fn.name,
        description: typeof fn.description === 'string' ? clip(fn.description) : '',
        inputSchema: fn.parameters ?? null,
      })
    }
  }
  return listed
}

/* ── Anthropic Messages ──────────────────────────────────────────────── */

function anthropicSystem(system: unknown): string {
  if (typeof system === 'string') return system
  if (!Array.isArray(system)) return ''
  return system.map((block) => blockText(block)).filter((text) => text !== '').join('\n\n')
}

function anthropicMessages(messages: unknown): ApiSpyMessage[] {
  if (!Array.isArray(messages)) return []
  return messages.map((message) => {
    if (!isRecord(message)) return { role: 'unknown', blocks: [otherBlock(message)] }
    const role = typeof message.role === 'string' ? message.role : 'unknown'
    const content = message.content
    const blocks: ApiSpyBlock[] = typeof content === 'string' || !Array.isArray(content)
      ? contentBlocks(content)
      : content.map((block) => anthropicBlock(block))
    return { role, blocks }
  })
}

function anthropicTools(tools: unknown): ApiSpyTool[] {
  if (!Array.isArray(tools)) return []
  const listed: ApiSpyTool[] = []
  for (const tool of tools) {
    if (!isRecord(tool) || typeof tool.name !== 'string') continue
    listed.push({
      name: tool.name,
      description: typeof tool.description === 'string' ? clip(tool.description) : '',
      inputSchema: tool.input_schema ?? null,
    })
  }
  return listed
}

function anthropicBlock(block: unknown): ApiSpyBlock {
  if (!isRecord(block)) return otherBlock(block)
  if (block.type === 'text' && typeof block.text === 'string') return textBlock(block.text)
  if (block.type === 'image') {
    const source = isRecord(block.source) ? block.source : {}
    const media = typeof source.media_type === 'string' ? source.media_type : 'image'
    return { kind: 'image', text: null, name: null, id: null, detail: media, json: block.source ?? null }
  }
  if (block.type === 'tool_use') {
    return {
      kind: 'tool_use',
      text: null,
      name: typeof block.name === 'string' ? block.name : null,
      id: typeof block.id === 'string' ? block.id : null,
      detail: null,
      json: block.input ?? null,
    }
  }
  if (block.type === 'tool_result') {
    return toolResultBlock({
      id: typeof block.tool_use_id === 'string' ? block.tool_use_id : null,
      name: null,
      content: block.content,
      isError: block.is_error === true,
    })
  }
  if (block.type === 'thinking' || block.type === 'redacted_thinking') {
    return {
      kind: 'thinking',
      text: typeof block.thinking === 'string' ? clip(block.thinking) : null,
      name: null,
      id: null,
      detail: block.type,
      json: block,
    }
  }
  return otherBlock(block)
}

/* ── 共用 ────────────────────────────────────────────────────────────── */

function contentBlocks(content: unknown): ApiSpyBlock[] {
  if (content === undefined || content === null) return []
  if (typeof content === 'string') return content === '' ? [] : [textBlock(content)]
  if (!Array.isArray(content)) return [otherBlock(content)]
  return content.map((part) => {
    if (typeof part === 'string') return textBlock(part)
    if (!isRecord(part)) return otherBlock(part)
    if (part.type === 'text' && typeof part.text === 'string') return textBlock(part.text)
    if (part.type === 'image_url') {
      const image = isRecord(part.image_url) ? part.image_url : {}
      const url = typeof image.url === 'string' ? image.url : ''
      return { kind: 'image', text: null, name: null, id: null, detail: url.startsWith('data:') ? '内联图片' : '网址', json: { url: url.length > 300 ? `${url.slice(0, 300)}…` : url } }
    }
    if (part.type === 'input_image' || part.type === 'image') {
      const source = isRecord(part.source) ? part.source : part
      const media = typeof source.media_type === 'string' ? source.media_type : 'image'
      return { kind: 'image', text: null, name: null, id: null, detail: media, json: part }
    }
    return otherBlock(part)
  })
}

function contentText(content: unknown): string {
  if (typeof content === 'string') return clip(content)
  if (!Array.isArray(content)) return content === undefined || content === null ? '' : clip(safeJson(content))
  return content.map((part) => blockText(part)).filter((text) => text !== '').join('\n')
}

function blockText(block: unknown): string {
  if (typeof block === 'string') return clip(block)
  if (isRecord(block) && typeof block.text === 'string') return clip(block.text)
  if (isRecord(block) && (block.type === 'image' || block.type === 'input_image')) return `[图片 ${imageMediaOf(block)}]`
  return ''
}

function imageMediaOf(block: Record<string, unknown>): string {
  const source = isRecord(block.source) ? block.source : block
  if (typeof source.media_type === 'string') return source.media_type
  const url = typeof block.image_url === 'string' ? block.image_url : ''
  return /^data:([^;,]+)/.exec(url)?.[1] ?? 'image'
}

function textBlock(text: string): ApiSpyBlock {
  return { kind: 'text', text: clip(text), name: null, id: null, detail: null, json: null }
}

function toolResultBlock(input: { readonly id: string | null; readonly name: string | null; readonly content: unknown; readonly isError: boolean }): ApiSpyBlock {
  return {
    kind: 'tool_result',
    text: clip(contentText(input.content)),
    name: input.name,
    id: input.id,
    detail: input.isError ? '错误' : null,
    json: isRecord(input.content) || Array.isArray(input.content) ? input.content : null,
  }
}

function otherBlock(value: unknown): ApiSpyBlock {
  return { kind: 'other', text: null, name: null, id: null, detail: null, json: value ?? null }
}

function parseArguments(value: unknown): unknown {
  if (typeof value !== 'string') return value ?? null
  try {
    return JSON.parse(value) as unknown
  } catch {
    return value
  }
}

function preview(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > 160 ? `${flat.slice(0, 160)}…` : flat
}

function clip(text: string): string {
  if (text.length <= MAX_TEXT_CHARS) return text
  return `${text.slice(0, MAX_TEXT_CHARS)}\n…(太长,截断了;原长 ${text.length} 个字符)`
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length
}

function positive(value: number): number {
  return Number.isFinite(value) && value >= 1 ? Math.floor(value) : 1
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}
