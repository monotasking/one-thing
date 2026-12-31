# messages

What a message, a part of it and a tool result hold.

What goes to a model: `view`, `compact`, `api.models` and `api.providers` use the same messages.

```ts
interface ModelMessage {
  id: string // Any unique string in messages you make yourself.
  role: 'system' | 'user' | 'assistant' // Results of tools are in `assistant`, next to their call. `system` is a note of onething between two messages.
  content: ModelContentPart[]
}

type ModelContentPart =
  | { kind: 'text'; text: string }
  | {
      kind: 'reasoning'
      text: string
      signature?: string // From the provider. Send it back unchanged with the thought.
      encryptedContent?: string // As `signature`.
      thoughtSignature?: string // As `signature`.
    }
  | ModelMedia
  | {
      kind: 'tool_use'
      id: string // The id of the call.
      name: string // The name of the tool.
      input: unknown // The arguments.
    }
  | {
      kind: 'tool_result'
      toolUseId: string // The `id` of the call it answers.
      content: string
      isError: boolean // true when the tool failed.
      media?: ModelMedia[] // Images and documents the tool gave, next to the text in `content`.
    }

type ToolResult =
  | {
      text: Inline // What the model reads.
      fullBytes?: number // Size before it was cut. Missing when nothing was cut.
      read?: HandleRead // Set when a numbered item was read: how far.
      media?: ToolMedia[] // Images and documents.
    }
  | {
      ref: Ref // The whole result, when it is long.
    }

interface ModelMedia {
  kind: 'image' | 'document'
  mime: string // Such as `image/png` or `application/pdf`.
  name: string
  data: string // Base64, without `data:` in front.
}

// `api.sessions.textOf(sessionId, value)` gives the string.
type Inline = string | { ref: Ref }

interface HandleRead {
  handle: string // The number after `#`.
  through: number // Read up to here.
}

interface ToolMedia {
  name: string
  ref: Ref // The content.
  pages?: number // Pages of a document.
  cardOnly?: true // Shown to the user, not given to the model.
}

// Points to saved content.
interface Ref {
  hash: string // Its name.
  bytes: number
  mime?: string
}
```
