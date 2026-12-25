import type { McpServerCard } from '@onething/contract/mcp'
import { clipped, type ExtensionApi, type ExtensionTexts } from '@onething/backend-next/extension'
import { exampleFlags, paramLines } from './mcp-call-params.js'
import type { McpAction } from './mcp-connection.js'

export const MCP_MANUAL_TEXT_FILE = 'mcp-manual.md'

export const MCP_MANUAL_STORAGE = 'derived'

export const MCP_MANUAL_LIMIT_CHARS = 12_000

const MANUAL_NAME = 'SKILL.md'

const EXAMPLES = 2

export class McpManuals {
  private last: Promise<unknown> = Promise.resolve()

  constructor(private readonly storage: ExtensionApi['storage'], private readonly texts: ExtensionTexts) {}

  write(card: McpServerCard, actions: readonly McpAction[]): Promise<string> {
    const text = this.texts.section(MCP_MANUAL_TEXT_FILE, 'file', {
      server: card.id,
      description: JSON.stringify(`${card.name} (MCP server): ${clipped(actions.map(({ name }) => name).join(', '), 400)}`),
      body: this.body(card.id, actions),
    })
    return this.inOrder(() => this.storage.writeText(MCP_MANUAL_STORAGE, `${card.id}/${MANUAL_NAME}`, `${text}\n`))
  }

  keepOnly(ids: readonly string[]): Promise<void> {
    return this.inOrder(async () => {
      for (const id of await this.storage.list(MCP_MANUAL_STORAGE)) if (!ids.includes(id)) await this.storage.remove(MCP_MANUAL_STORAGE, id)
    })
  }

  body(server: string, actions: readonly McpAction[]): string {
    const examples = examplesOf(server, actions)
    const all = actions.map((action) => `### ${action.name}\n${[action.description, paramLines(action.inputSchema)].filter((part) => part !== '').join('\n')}`).join('\n\n')
    const long = all.length > MCP_MANUAL_LIMIT_CHARS
    return this.texts.section(MCP_MANUAL_TEXT_FILE, long ? 'body-long' : 'body', {
      server,
      examples: examples.map((line) => `    ${line}`).join('\n'),
      together: examples.join('; echo ---; '),
      actions: long ? this.index(actions) : all,
    })
  }

  index(actions: readonly McpAction[]): string {
    return actions.map(({ name, description }) => `${name}  ${clipped(description.split('\n')[0], 160)}`).join('\n')
  }

  private inOrder<T>(task: () => Promise<T>): Promise<T> {
    const result = this.last.then(task)
    this.last = result.catch(() => undefined)
    return result
  }
}

function examplesOf(server: string, actions: readonly McpAction[]): readonly string[] {
  const readingFirst = [...actions.filter(({ readOnly }) => readOnly), ...actions.filter(({ readOnly }) => !readOnly)]
  return readingFirst.slice(0, EXAMPLES).map((action) => ['mcp-call', server, action.name, ...exampleFlags(action.inputSchema)].join(' '))
}
