import type { RequestPreview } from '@onething/contract/session'
import type { SessionTask, ToolSpec, TurnBlock } from '@onething/contract/stages'
import { renderSystemReminder } from './session-context-update.js'
import { composeSystem } from './session-model-view.js'

const NOTHING = '(无)'

export function requestPreviewOf(task: SessionTask, environmentBlocks: readonly TurnBlock[], surface: readonly ToolSpec[], usage: readonly { id: string; usage: string }[]): RequestPreview {
  const facts = {
    providerId: task.settings.providerId,
    modelId: task.settings.modelId,
    thinking: task.settings.thinking,
    system: composeSystem(task.settings.systemPrompt, task.memory.system, usage).system,
    tools: surface.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
    environment: environmentBlocks.length === 0 ? null : renderSystemReminder(environmentBlocks),
  }
  return { ...facts, text: requestPreviewText(facts) }
}

export function requestPreviewText(preview: Omit<RequestPreview, 'text'>): string {
  const model = `模型 ${preview.providerId} / ${preview.modelId}${preview.thinking === null ? '' : ` · 思考 ${preview.thinking}`}`
  const tools = preview.tools.map((tool) => [`── ${tool.name} ──`, tool.description, JSON.stringify(tool.inputSchema ?? null, null, 2)].filter((piece) => piece !== '').join('\n\n'))
  return `${[
    model,
    section('system', preview.system),
    section(`tools(${preview.tools.length})`, tools.join('\n\n')),
    section('环境块(挂在下一条用户消息前面)', preview.environment ?? ''),
  ].join('\n\n')}\n`
}

function section(title: string, body: string): string {
  return `══ ${title} ══\n\n${body === '' ? NOTHING : body}`
}
