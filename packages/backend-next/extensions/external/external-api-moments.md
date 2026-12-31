# moments

What each moment gives, what a handler can change, how long it has.

- `api.stages.transform(moment, handler)` returns only the fields to change, or nothing. `api.stages.observe(moment, handler)` looks and holds nothing up. A handler gets the data, then a `StageContext`. The session id is always in the second one.
- `api.stages.answer(moment, handler)` does that step instead of onething. Only `compact` has it. One extension does it at a time: one with a matching `when` first, then the one enabled last, then onething itself.
- All three take options before the handler. `{ when: { provider: 'my-api' } }` limits it to turns that use a model of that provider, and it ends by itself when the user picks another one. For `contribute` the model the user picked counts, not one set by an extension.
- A returned field replaces the whole field. To change one part of `params` or `override`, spread the old value: `{ params: { ...params, temperature: 0 } }`. Fields marked "adds to what is there" take an array that is appended. `replace` and `annotations` are merged by key.
- When two extensions return the same field of the same moment, the turn fails and names both. For `replace` and `annotations` this counts per key. Fields that add never clash. In `contribute` nothing clashes: extensions apply in the order they were installed, the later one wins.
- A field that is not in "Can return" drops everything this handler returned.
- Three failures in a row, running out of time included: for `toolCall.before` and `toolCall.after` the handler rests for one minute, and a resting `toolCall.before` still blocks every tool. For every other moment the extension is stopped until its files change or the user turns it on again.

## contribute

`transform`. Time: 1 s. When the handler fails: nothing is changed. Data: `ContributeStage`.

Can return: `tools`, `model`, `thinking`, `values`, `system` (adds to what is there), `turn` (adds to what is there).

For what holds for a whole conversation. Asked when something it is given has changed, not on every message: the answer is kept and used for every turn. When the answer depends on anything else, such as a file, the time or a value kept in the extension, call `api.sessions.invalidate()` when that changes. Do not call it inside this handler, that throws. It goes over what the user picked, and the user sees which extension did it. Removing a tool does not forbid an action, because another tool can do the same: use `toolCall.before` for that.

## turnSetup

`transform` or `observe`. Time: 2 s. When the handler fails: nothing is changed. Data: `TurnSetup`.

Can return: `override`, `askPolicy`, `reject`, `promptEphemeral` (adds to what is there).

Once for each turn, before the first request. For what depends on this one message.

## compact

`answer`. Time: no limit. When the handler fails: the turn fails. Data: `Compact`.

The history is about to get too long, or the user pressed the button for it. Return the summary and the last message it stands for: everything up to that message is replaced by the summary, for good. `throughMessageId` has to be one of `landable`. Return nothing to leave the history as it is, for example because the provider keeps its own; the button then tells the user who manages the history. Failing ends the turn, nobody else is tried. Without `when` it takes over every conversation, so the user is asked once more and it has no effect until then.

## view

`transform` or `observe`. Time: no limit. When the handler fails: the turn fails. Data: `View`.

Can return: `hide` (adds to what is there), `replace`.

Before every request of a turn, also after each round of tools. It sees the history after it was compacted. Messages can be hidden or get other content. They cannot be added, moved or given another role. `hide` and `replace` only hold for this request, so return them every time. Keep a `tool_use` part and its `tool_result` together.

## request.before

`transform` or `observe`. Time: 0.05 s. When the handler fails: nothing is changed. Data: `RequestBefore`.

Can return: `params`.

Every request of a turn. Too short for anything that waits.

## request.after

`observe`. Time: 5 s. When the handler fails: nothing is changed. Data: `RequestAfter`.

Every request, also those of `api.models` and of onething itself, such as making a title. `purpose` tells them apart.

## part.chunk

`observe`. Time: 5 s. When the handler fails: nothing is changed. Data: `PartChunk`.

Every piece as it arrives, up to hundreds in one answer. Not for `api.models`.

## part.end

`transform` or `observe`. Time: 2 s. When the handler fails: nothing is changed. Data: `PartEnd`.

Can return: `content`, `annotations`.

A finished piece of the answer, before it is saved. What is returned is what the user sees and what the model reads later.

## toolCall.before

`transform` or `observe`. Time: 30 s. When the handler fails: the tool is blocked. Data: `ToolCallBefore`.

Can return: `veto`.

A tool is about to run, before the user is asked for permission. It can only block. To change the arguments, block and say in `reason` what to do instead. When `veto` is already set by another extension, return nothing.

## toolCall.after

`transform` or `observe`. Time: 2 s. When the handler fails: nothing is changed. Data: `ToolCallAfter`.

Can return: `result`, `ok`, `notes` (adds to what is there).

A tool has finished, before the model reads the result.

## settle

`observe`. Time: 5 s. When the handler fails: nothing is changed. Data: `Settle`.

The turn is over, however it ended.

## Types

`TaskIdentity`: see `extension api conversation`.
`TaskSettings`: see `extension api conversation`.
`SessionTask`: see `extension api conversation`.
`ModelMessage`: see `extension api messages`.
`ModelContentPart`: see `extension api messages`.
`ToolResult`: see `extension api messages`.

```ts
interface ExtensionApi {
  stages: ExtensionStages
}

interface ExtensionStages {
  // Not for moments that only observe, that throws. The function it returns stops it.
  transform<S extends TransformStage>(stage: S, fn: Transform<S>): () => void
  transform<S extends TransformStage>(stage: S, options: RegisterOptions, fn: Transform<S>): () => void
  // One at a time and in order for each extension.
  observe<S extends Stage>(stage: S, fn: Observe<S>): () => void
  observe<S extends Stage>(stage: S, options: RegisterOptions, fn: Observe<S>): () => void
  // The function it returns gives the step back.
  answer<S extends AnswerStage>(stage: S, fn: Answer<S>): () => void
  answer<S extends AnswerStage>(stage: S, options: AnswerOptions<S>, fn: Answer<S>): () => void
}

interface ContributeStage {
  identity: TaskIdentity
  ext: Record<string, unknown> // What this extension saved in the conversation. Empty, there is no way to save there yet.
  own: Record<string, unknown> // What the user picked by hand, such as `model`, `thinking`, `tools`. Missing when not picked.
  settings: TaskSettings // As it is without extensions from folders.
  tools: ToolsChange // Only to return.
  model: ModelChoice // Only to return. Ignored when the model is not in the list.
  thinking: ThinkingLevel // Only to return. Ignored when the model does not have this level.
  values: Record<string, unknown> // Only to return. Today one key works: `{ skills: ['name'] }`.
  system: SystemSegment[] // Only to return. Instructions for the whole conversation.
  turn: TurnBlock[] // Only to return. Goes with the messages, for what can change during the conversation.
}

interface TurnSetup {
  runId: string
  sessionId: string
  branchId: string
  userMessage: {
    id: string
    content: Inline
    source: string // `user` when the user wrote it. Otherwise `task`, `ext:<id>`, `job:<id>` or `session:<id>`.
  }
  task: SessionTask // The conversation at this moment: settings, tools, texts.
  isFirstInSession: boolean
  override: TurnOverride // Another model or system prompt for this turn only.
  askPolicy: AskPolicy // How long a permission question waits.
  reject: { by: string; reason: string } | null // Refuses the turn. `by` is the id of the extension, the user sees `reason`.
  promptEphemeral: TurnBlock[] // Text the model reads in this turn only. It is not saved.
}

interface Compact {
  trigger: 'auto' | 'manual' // `manual` when the user pressed the button.
  branchId: string
  messages: ModelMessage[] // The history as the model would get it now.
  landable: string[] // Ids of messages a summary may end at, oldest first. Empty when there is nothing to compact.
  usedTokens: number // Of the whole request, counted by onething.
  contextWindow: number
  maxOutputTokens: number
  providerId: string
  modelId: string
}

interface View {
  runId: string
  messages: ModelMessage[] // What the model is about to read, oldest first. Images are already loaded.
  hide: string[] // Message ids.
  replace: Record<string, ModelContentPart[]> // New content by message id. All parts, not only the changed ones.
}

interface RequestBefore {
  runId: string
  index: number // 0 for the first request of the turn.
  providerId: string
  modelId: string
  system: string
  messages: ModelMessage[]
  tools: ToolSpec[]
  inputTokens: number // Estimated size of this request, corrected with the size the model reported last time.
  params: RequestParams
}

interface RequestAfter {
  runId: string // Empty when it was not part of a turn.
  index: number // 0 for the first request of the turn. -1 when it was not part of a turn.
  providerId: string
  modelId: string
  purpose: 'turn' | string // `turn` for the answer in a conversation. Otherwise the word given to `api.models`.
  params: RequestParams
  usage: Usage // Zeros when `error` is set.
  finish: 'stop' | 'tool_calls' | 'length' | 'error'
  error: { name: string; message: string } | null
}

interface PartChunk {
  runId: string
  requestIndex: number // Which request of the turn.
  partIndex: number // Which piece of that answer.
  kind: PartKind // `tool_input` is the JSON of the arguments being written.
  text: string // Only the new text, not everything so far.
  seq: number // Counts the chunks of one piece.
}

interface PartEnd {
  runId: string
  requestIndex: number
  partIndex: number
  kind: PartKind
  raw: Inline | Ref // As the model gave it.
  content: Inline | Ref // What will be saved. Return a string.
  annotations: Record<string, unknown> // Extra data saved with the piece. `signature`, `encryptedContent` and `thoughtSignature` belong to the provider, leave them.
}

interface ToolCallBefore {
  runId: string
  id: string // Same in `toolCall.after`.
  toolId: string // Such as `bash`, `read`, `edit`, `write`.
  args: unknown // What the model gave, `extension api tools` lists them. For `bash`: `{ command }`.
  veto: { by: string; reason: string } | null // `by` is the id of the extension. The model reads `reason`.
}

interface ToolCallAfter {
  runId: string
  id: string // Same as in `toolCall.before`.
  toolId: string
  args: unknown
  effects: string[] // Kinds of action that were allowed for this call.
  decision: PermissionDecision // `deny` when it was blocked or refused.
  result: ToolResultData // What the model will read. A returned one replaces it whole.
  ok: boolean // false when it failed. It can be turned around.
  notes: string[] // Texts added below the result. Not added when the result is `{ ref }`.
}

interface Settle {
  runId: string
  outcome: 'completed' | 'failed' | 'aborted' | 'rejected' // `aborted` when it was stopped, `rejected` when an extension refused the turn.
  lastAssistantText: Inline | null // null when there is no answer.
  usage: Usage // All requests of the turn together.
  requests: number // How many times the model was asked.
}

type Transform<S extends Stage> = (data: Readonly<StageData[S]>, ctx: StageContext) => Patch<S> | undefined | void | Promise<Patch<S> | undefined | void>

interface RegisterOptions {
  // Leave out for every conversation.
  when?: {
    provider: string // The id of a provider.
  }
}

type Observe<S extends Stage> = (data: Readonly<StageData[S]>, ctx: StageContext) => void | Promise<void>

type Answer<S extends AnswerStage> = (data: Readonly<StageData[S]>, ctx: StageContext) => StageAnswer<S> | undefined | void | Promise<StageAnswer<S> | undefined | void>

type AnswerStage = 'compact'

interface AnswerOptions<S extends AnswerStage> {
  at?: number | null // 0 to 1: how full the context window has to be, default 0.8. null means only when the user asks.
  // As in `RegisterOptions`.
  when?: {
    provider: string // The id of a provider.
  }
}

// Tool ids or names of sets.
interface ToolsChange {
  set?: string[] // Replaces all. Then `add`, then `remove`.
  add?: string[]
  remove?: string[]
}

interface ModelChoice {
  providerId: string
  modelId: string
}

type ThinkingLevel = 'off' | 'on' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

interface SystemSegment {
  id: string // Any name, unique within the extension.
  text: string
  order?: number // Smaller comes first. Default 500, after the texts of onething.
}

interface TurnBlock {
  key: string // Any name, unique within the extension.
  text: Inline
}

// `api.sessions.textOf(sessionId, value)` gives the string.
type Inline = string | { ref: Ref }

interface TurnOverride {
  providerId?: string
  modelId?: string
  systemPrompt?: SystemPromptMode // `{ mode: 'replace', text }` uses only this text.
}

interface AskPolicy {
  wait: number | 'forever' // Milliseconds, then it counts as no. Normally `forever`.
  unanswered: 'reject' | 'ask-again' // No effect yet. Copy the old value.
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

interface Usage {
  inputTokens: number // All input, the cached part included.
  outputTokens: number // All output, thinking included.
  cachedInputTokens?: number // Part of `inputTokens` read from the cache.
  cacheWriteInputTokens?: number // Part of `inputTokens` written to the cache.
  reasoningTokens?: number // Part of `outputTokens` spent on thinking.
}

type PartKind = 'text' | 'reasoning' | 'image' | 'tool_input'

// Points to saved content.
interface Ref {
  hash: string // Its name.
  bytes: number
  mime?: string
}

type PermissionDecision = 'allow' | 'deny'

type ToolResultData = ToolResult

interface StageContext {
  signal: AbortSignal // Aborted when the user stops the turn or time is up. Pass it on to `fetch`.
  sessionId: string
  spaceId: string // `default` unless the user made more spaces.
  runId: string | null // null in `contribute`.
}

type StageAnswer<S extends AnswerStage> = StageAnswers[S]['answer']

// compose: the texts of onething and the extensions together. replace: only `text`.
type SystemPromptMode = { mode: 'compose' } | { mode: 'replace'; text: string }

interface StageAnswers {
  compact: {
    options: { at?: number | null }
    answer: Compaction // Or nothing, then the history stays as it is.
  }
}

interface Compaction {
  throughMessageId: string // The last message the summary stands for.
  summary: string // What the model reads instead.
}
```
