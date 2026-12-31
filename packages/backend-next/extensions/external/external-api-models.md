# models

Ask a model.

- Every call costs the user money, also without a `sessionId`.
- Give `providerId` and `modelId`, or `sessionId` to use the model of that conversation.
- Tools are not run. Run the call yourself, then ask again with a `tool_use` part and a `tool_result` part added in one `assistant` message.
- `stream` gives `text` and `thinking` as they arrive, then the calls, then one `end`. Leaving the loop or aborting `signal` stops the request.
- A failure throws, with `status` when the provider gave one. `stream` gives what had arrived first.

`ModelMessage`: see `extension api messages`.

```ts
interface ExtensionApi {
  models: ExtensionModels
}

interface ExtensionModels {
  complete(input: CompletionInput): Promise<CompletionOnWire> // Answers at once.
  stream(input: CompletionInput): AsyncIterable<ModelEvent> // Answers piece by piece.
  // All models that can be used now, those of the default space without `where`.
  list(where?: {
    sessionId?: string // Those of the space of this conversation.
    spaceId?: string
  }): Promise<UsableModelOnWire[]>
}

interface CompletionInput {
  sessionId?: string // Uses the model of this conversation. Its messages are not sent, put what is needed in `messages`.
  spaceId?: string // Default `default`. Whose keys are used.
  providerId?: string // Goes before the one of `sessionId`.
  modelId?: string // Goes before the one of `sessionId`.
  system?: string
  messages: ModelMessage[]
  purpose: string // One word for what it is for. The costs are kept under it.
  params?: RequestParams
  tools?: OfferedTool[]
  signal?: AbortSignal // Aborting it stops the request.
}

interface CompletionOnWire {
  text: string // Without the thoughts.
  // Not run.
  toolCalls: {
    id: string // Use it as `toolUseId` in the result.
    name: string
    args: unknown
  }[]
  usage: Usage
  finish: 'stop' | 'tool_calls' | 'length' | 'error' // `length` when the limit was reached.
}

type ModelEvent =
  | {
      type: 'end'
      finish: 'error' | 'length' | 'stop' | 'tool_calls' // `tool_calls` when it wants a result, `length` when the limit was reached.
      usage: {
        inputTokens: number
        outputTokens: number
        cachedInputTokens?: number
        cacheWriteInputTokens?: number
        reasoningTokens?: number
      }
    }
  | {
      type: 'text'
      text: string // Only the new text, not everything so far.
    }
  | {
      type: 'thinking'
      text: string // Only the new text, not everything so far.
    }
  | {
      type: 'toolCall'
      id: string // Use it as `toolUseId` in the result.
      name: string
      args: Record<string, unknown> // Whole, as an object.
    }
  | {
      type: 'toolRan'
      name: string
      args: Record<string, unknown> // Whole, as an object.
      result: string // What the tool gave back. `toolRan` only comes from a provider, `api.models.stream` never gives it.
      ok: boolean // false when the tool failed.
    }

interface UsableModelOnWire {
  providerId: string
  providerName: string // What the user sees.
  modelId: string
  contextWindow: number // Tokens it can read, 128000 when nobody said.
  maxOutputTokens: number // Tokens it can write.
  thinking: ModelThinking
  images: boolean // It can read images.
  documents: boolean // It can read PDF files.
  tools: boolean // It can call tools.
}

interface RequestParams {
  temperature?: number
  maxTokens?: number // Limit for the answer.
  thinking?: ThinkingLevel // One of the levels of the model.
  extra?: Record<string, unknown> // Added to the request as it is, for what only this provider knows.
}

interface OfferedTool {
  name: string
  description: string
  inputSchema: unknown // JSON Schema, `{ type: 'object', properties }`.
}

interface Usage {
  inputTokens: number // All input, the cached part included.
  outputTokens: number // All output, thinking included.
  cachedInputTokens?: number // Part of `inputTokens` read from the cache.
  cacheWriteInputTokens?: number // Part of `inputTokens` written to the cache.
  reasoningTokens?: number // Part of `outputTokens` spent on thinking.
}

interface ModelThinking {
  levels: ThinkingLevel[] // The ones it has. Only `off` when it cannot think.
  default: ThinkingLevel
}

type ThinkingLevel = 'off' | 'on' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
```

## Example

Lets other programs on this machine use the models. `lend` in bash prints the address and the key.

```ts
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { defineExtension } from '@onething/extension-sdk'

export default defineExtension({
  manifest: { id: 'lend', name: 'Lend', version: '1.0.0', description: 'Lets other programs on this machine use the models' },
  activate(api) {
    const key = randomUUID()
    const server = createServer(async (request, response) => {
      if (request.headers.authorization !== `Bearer ${key}`) return void response.writeHead(401).end()
      const gone = new AbortController()
      response.on('close', () => { gone.abort() })
      try {
        let body = ''
        for await (const piece of request) body += piece
        const { providerId, modelId, text } = JSON.parse(body) as { providerId: string; modelId: string; text: string }
        const messages = [{ id: '1', role: 'user' as const, content: [{ kind: 'text' as const, text }] }]
        for await (const event of api.models.stream({ providerId, modelId, purpose: 'lend', messages, signal: gone.signal })) {
          if (event.type === 'text') response.write(event.text)
          if (event.type === 'end') response.write(`\n${event.finish}, ${event.usage.outputTokens} tokens\n`)
        }
      } catch (err) {
        response.write(`failed: ${(err as { status?: number }).status ?? String(err)}\n`)
      }
      response.end()
    }).listen(0, '127.0.0.1')
    api.onDispose(() => { server.close() })
    api.commands.register({ name: 'lend', run: async () => {
      const models = (await api.models.list()).map(({ providerId, modelId }) => ({ providerId, modelId }))
      return { stdout: `${JSON.stringify({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, key, models })}\n`, stderr: '', exitCode: 0 }
    } })
  },
})
```
