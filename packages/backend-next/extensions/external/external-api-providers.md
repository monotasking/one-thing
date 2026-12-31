# providers

Add a model provider.

- There are two ways. `provides.provider` in the manifest with `api.provider.answer(handler)` in `activate`: it runs only while its models are used. `api.providers.register`: it runs all the time. Take the second when it works in the background, gets its list of models from the network or speaks a known format (`baseUrl`). An extension uses one of the two, not both.
- With `provides`, enabling runs `activate` once as a check. It starts when a conversation picks one of its models or something asks one of them, a message waits until it has started, and it stops after 10 minutes without use. When it cannot start, the turn fails with the reason. What it keeps in memory is gone after a stop: use `api.storage`.
- With `provides`, every moment works only in conversations that use its provider, without writing `when`. Another provider in `when` is refused. Its commands and timers exist only while it runs.
- The handler of `api.provider.answer` is the same as `stream` below, and it is called once in `activate`.
- `register`: give `baseUrl` with `format`, or `stream`. Not both.
- With `stream`, `models` is required. With `baseUrl` it can be left out when the provider lists its own.
- Unknown fields are refused, in the provider and in every event.
- A wrong provider stops the extension from loading, throws at `register` or shows up in `extension log <id>`, and is not in the menu.
- `messages` in `stream` is the whole conversation, so it can hold `reasoning`, `image`, `document` and `tool_result` with `media`. A call and its result are in the same `assistant` message, several rounds one after another. A `system` message can stand between the others: send it as `user` when the provider takes it only at the start.
- `stream` yields `text` and `thinking` in pieces, a `toolCall` whole, and `end` last. Without `end` it counts as `finish: 'stop'` with no tokens. Events after `end` are ignored. When there was a `toolCall`, `stop` is read as `tool_calls`.
- A service that runs tools by itself reports each one with `toolRan`, after it has finished and in the order of the texts around it. It is shown to the user as run by this provider and kept in the conversation. onething does not run it, ask the user or call `toolCall.before` for it, and it is not in later `messages`. A tool reported as `toolCall` is really run by onething.
- Throw to fail: `throw Object.assign(new Error(text), { status: response.status })`. `status` is how a bad key (401) or an empty balance (402) is recognised, and how another key of the user is tried.
- A service that keeps the conversation itself recognises it by `sessionId` and `branchId`. After "edit and send" or "try again" the messages are no longer the ones it saw before: compare the ids in `messages` with what it has, and start over from the first one that differs. `messages` is always complete.

`ModelMessage`: see `extension api messages`.

```ts
interface ExtensionApi {
  providers: {
    register(provider: ModelProvider): () => void // Adds a provider to the model menu. The function it returns takes it away.
  }
  provider: {
    answer(stream: (request: ModelRequest) => AsyncIterable<ModelEventGiven>): () => void // Answers the requests for the provider in `provides`. The function it returns takes it away.
  }
}

interface ModelProvider {
  stream?(request: ModelRequest): AsyncIterable<ModelEventGiven> // Answers one request. For a provider that speaks none of the formats.
  models?: OfferedModelGiven[]
  format?: 'openai-chat' | 'openai-responses' | 'anthropic-messages' | 'gemini-generate-content' // What it speaks. Most are `openai-chat`.
  name: string // What the user sees.
  id: string // Lowercase letters, digits and hyphens, starting with a letter. Not one that is taken.
  needsKey?: boolean // Default true: the user puts a key in Settings, Models. With false it works at once and `apiKey` in `stream` is `''`.
  baseUrl?: string // What comes before `/chat/completions`, `/responses`, `/v1/messages` or `/v1beta/models`.
  headers?: Record<string, string> // Added to every request. Only with the two `openai-` formats.
}

interface ModelRequest {
  signal: AbortSignal // Aborted when the user stops. Pass it on to `fetch`.
  modelId: string
  system: string // The instructions. They are not in `messages`.
  messages: ModelMessage[] // The whole conversation, oldest first.
  tools: ToolSpec[] // Empty when there are none.
  params: RequestParams // Leave out of the request what is not set.
  apiKey: string // The key of the user. `''` with `needsKey: false`.
  sessionId: string | null // null when it belongs to no conversation.
  branchId: string | null // Set only for the answer in a conversation. null for a title, `api.models` and everything else.
  purpose: string // `turn` for the answer in a conversation, otherwise what it is for.
}

type ModelEventGiven =
  | {
      type: 'end'
      finish: 'error' | 'length' | 'stop' | 'tool_calls' // `length` when the limit was reached.
      // Leave it out when the provider does not tell, it counts as 0. Whole numbers.
      usage?: {
        inputTokens: number // All input, the cached part included.
        outputTokens: number // All output, thinking included.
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
      id: string // Any unique string, the result comes back with it as `toolUseId`.
      name: string
      args: Record<string, unknown> // Whole, as an object. Collect the pieces first.
    }
  | {
      type: 'toolRan'
      name: string
      result: string // What the tool gave back.
      args?: Record<string, unknown> // Whole, as an object. Collect the pieces first.
      ok?: boolean // false when the tool failed. Default true.
    }

interface ProvidedProviderGiven {
  models: OfferedModelGiven[] // At least one. The menu shows these also while the extension is stopped.
  name: string // What the user sees.
  id: string // Lowercase letters, digits and hyphens, starting with a letter. Not one that is taken.
  needsKey?: boolean // Default true: the user puts a key in Settings, Models. With false it works at once and `apiKey` is `''`.
}

interface OfferedModelGiven {
  id: string // The name the provider uses.
  contextWindow?: number // Tokens it can read. Default 128000, shown as a guess.
  maxOutputTokens?: number // Tokens it can write. Default 8192, shown as a guess.
  // US dollars per million tokens. Left out: costs count as 0.
  price?: {
    input: number
    output: number
    cacheRead?: number // Default: as `input`.
    cacheWrite?: number // Default: as `input`.
    // Other prices for the whole request when the input is long.
    longContext?: {
      input: number
      output: number
      aboveInputTokens: number // Used when the input has more tokens than this.
      cacheRead?: number // Default: as `input` here.
      cacheWrite?: number // Default: as `input` here.
    }[]
  }
  // Leave out when it cannot think.
  thinking?: {
    levels: ('off' | 'on' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max')[] // What the user can choose from.
    default: 'off' | 'on' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' // Must be in `levels`.
  }
  images?: boolean // true when it can read images. Default false.
  documents?: boolean // true when it can read PDF files. Default false.
  tools?: boolean // false when it cannot call tools. Default true.
}

interface ToolSpec {
  name: string
  description: string
  inputSchema: unknown // JSON Schema.
  origin: string // Who added the tool. Do not send it to a provider.
}

interface RequestParams {
  temperature?: number
  maxTokens?: number // Limit for the answer.
  thinking?: ThinkingLevel // One of the levels of the model.
  extra?: Record<string, unknown> // Added to the request as it is, for what only this provider knows.
}

type ThinkingLevel = 'off' | 'on' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
```

## Example

A provider that speaks a known format. Take the numbers from its documentation, do not guess them.

```ts
import { defineExtension } from '@onething/extension-sdk'

export default defineExtension({
  manifest: { id: 'acme', name: 'Acme', version: '1.0.0', description: 'Adds the models of Acme' },
  activate(api) {
    api.providers.register({
      id: 'acme', name: 'Acme', baseUrl: 'https://api.acme.example/v1', format: 'openai-chat',
      models: [{ id: 'acme-1', contextWindow: 200000, maxOutputTokens: 32000, price: { input: 1, output: 4 }, thinking: { levels: ['off', 'low', 'high'], default: 'off' }, images: true }],
    })
  },
})
```

One that speaks its own format, here plain text in pieces.

```ts
import { defineExtension } from '@onething/extension-sdk'

const VENDOR = 'https://api.odd.example'

export default defineExtension({
  manifest: { id: 'odd', name: 'Odd', version: '1.0.0', description: 'Adds the model of Odd' },
  activate(api) {
    api.providers.register({
      id: 'odd', name: 'Odd', models: [{ id: 'odd-1', tools: false }],
      async *stream({ modelId, system, messages, params, apiKey, signal }) {
        const response = await fetch(`${VENDOR}/ask`, { method: 'POST', signal, headers: { 'x-key': apiKey }, body: JSON.stringify({ modelId, system, messages, params }) })
        if (!response.ok) throw Object.assign(new Error(await response.text()), { status: response.status })
        const decoder = new TextDecoder()
        for await (const bytes of response.body!) yield { type: 'text', text: decoder.decode(bytes, { stream: true }) }
        yield { type: 'end', finish: 'stop' }
      },
    })
  },
})
```

A service that keeps the history, runs its own tools and only gives text back. onething leaves the history alone while one of its models is picked, and takes care of it again when the user picks another provider. It runs only while it is used.

```ts
import { defineExtension } from '@onething/extension-sdk'

const SERVICE = 'https://api.my.example'

export default defineExtension({
  manifest: {
    id: 'my-api', name: 'My API', version: '1.0.0', description: 'Chat through My API',
    provides: { provider: { id: 'my-api', name: 'My API', needsKey: false, models: [{ id: 'chat', contextWindow: 1000000, tools: false }] } },
  },
  activate(api) {
    api.provider.answer(async function* ({ sessionId, branchId, purpose, messages, signal }) {
      const response = await fetch(`${SERVICE}/chat`, { method: 'POST', signal, body: JSON.stringify({ conversation: branchId === null ? null : `${sessionId}/${branchId}`, purpose, messages }) })
      if (!response.ok) throw Object.assign(new Error(await response.text()), { status: response.status })
      yield { type: 'text', text: await response.text() }
    })
    api.stages.answer('compact', { at: null }, () => undefined)
  },
})
```
