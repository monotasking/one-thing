import type { ToolSpec } from '@onething/contract/stages'
import type { ExtensionStagesApi, ExtensionTexts } from '@onething/backend-next/extension'

export const EXTERNAL_API_TOPICS = ['manifest', 'moments', 'messages', 'sessions', 'conversation', 'models', 'providers', 'basics'] as const
export const EXTERNAL_API_TOOLS = 'tools'
export const EXTERNAL_API_TEXTS = ['external-api.md', ...EXTERNAL_API_TOPICS.map(fileOf)]

function fileOf(topic: string): string {
  return `external-api-${topic}.md`
}

export class ExternalApiPages {
  private readonly offered = new Map<string, readonly ToolSpec[]>()

  constructor(private readonly texts: Pick<ExtensionTexts, 'get'>) {}

  watch(stages: Pick<ExtensionStagesApi, 'observe'>): void {
    stages.observe('request.before', ({ runId, tools }) => { if (runId !== '') this.offered.set(runId, tools) })
    stages.observe('settle', ({ runId }) => { this.offered.delete(runId) })
  }

  page(name: string | undefined, runId: string): string | null {
    if (name === undefined) return this.texts.get('external-api.md')
    if (name === EXTERNAL_API_TOOLS) return this.tools(runId)
    return EXTERNAL_API_TOPICS.some((topic) => topic === name) ? this.texts.get(fileOf(name)) : null
  }

  private tools(runId: string): string | null {
    const tools = this.offered.get(runId)
    return tools === undefined ? null : ['# tools', ...tools.map(({ name, inputSchema }) => `## ${name}\n\n\`\`\`json\n${JSON.stringify(inputSchema, null, 2)}\n\`\`\``)].join('\n\n')
  }
}
