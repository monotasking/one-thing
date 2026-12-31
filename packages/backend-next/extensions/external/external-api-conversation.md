# conversation

What `sessions.get`, `sessions.task` and `messagesOnBranch` give.

- What the user sees now is `api.sessions.messagesOnBranch(id)`. In `get(id).messages` all branches are mixed.
- A turn is one assistant message. Its `parts` hold the texts, thoughts and tool calls with their results, in order. `requestIndex` tells which answer of the model a part came from.
- Times are milliseconds since 1970.

`ToolResult`: see `extension api messages`.

```ts
interface FoldedSession {
  meta: FoldedMeta
  branches: Record<string, FoldedBranch> // By id. The first one is `main`.
  currentBranchId: string // The one the user sees.
  messages: FoldedMessage[] // All branches mixed, deleted ones too.
  notices: FoldedNotice[]
  permissions: FoldedPermission[] // Questions asked, with their answers.
  compactions: FoldedCompaction[] // Summaries that replaced older messages for the model.
  handles: Record<string, FoldedHandle> // Numbered items, by number.
  readThrough: Record<string, number> // How far each numbered item was read.
  ext: Record<string, unknown> // Data of extensions, by id.
  lastSeq: number // Grows with everything saved.
}

type FoldedMessage = FoldedUserMessage | FoldedAssistantMessage

interface SessionTask {
  identity: TaskIdentity
  settings: TaskSettings
  open: TaskOpen // What the conversation has at hand: calls in the background, numbered items.
  memory: TaskMemory // The texts the model gets.
  ext: Record<string, unknown> // Data of extensions, by id.
  inputsHash: string // Changes when anything here changes.
}

interface TaskIdentity {
  id: string // The session id.
  parentId: string | null // Set for a thread: the session it belongs to.
  spaceId: string
  kind: SessionKind
  ordinal: number | null // Number of the thread in its parent, from 1.
  channel: SessionChannel | null // Set when it comes from a chat app such as WeChat.
}

interface TaskSettings {
  workdir: string | null // null for a chat without a folder.
  yolo: boolean // true when nothing is asked, everything is allowed.
  providerId: string
  modelId: string
  thinking: ThinkingLevel | null // null when nothing was chosen, then the provider decides.
  executor: string // What runs the turn, normally `local`.
  systemPrompt: SystemPromptMode
  flags: Record<string, boolean> // Switches of built-in extensions.
  tools: string[] // Ids of the tools the model has, as in `toolId`.
  toolNames: string[] // The same as it was picked: tool ids and names of sets.
  values: Record<string, unknown> // Settings of built-in extensions, such as `skills`. null when not set.
}

interface FoldedMeta {
  id: string
  kind: SessionKind
  spaceId: string
  title: string | null
  parentSessionId?: string // Set for a thread.
  ordinal?: number // Number of the thread in its parent.
  channel?: SessionChannel // Set when it comes from a chat app.
  origin?: SessionOrigin // The message that led to this conversation.
  settings: FoldedSettings // Only what was picked. `api.sessions.task` gives what is used.
  loadedTools?: string[] // Tools the model loaded when it needed them.
  exit?: FoldedExit // Set when a thread is finished.
  pinned: boolean
  archived: boolean
  deleted: boolean
  createdAt: number | null
  updatedAt: number | null
  lastUserMessageAt?: number | null // The last message sent to it.
  ledgerVersion: number // Format of the saved file.
}

interface FoldedBranch {
  id: string
  parentBranchId: string | null // null for `main`.
  fromMessageId: string | null // The last message it shares with its parent. null when it starts empty.
  title?: string
  aside?: true // Set while it has never been the one the user sees.
}

interface FoldedNotice {
  id: string
  seq: number // Order within the conversation.
  time: number
  branchId: string
  kind: NoticeKind // `status` for those of `notify`.
  from: NoticeFrom
  text: string
  requestId?: string // The permission question it is about.
  effects?: string[] // What that question asks for.
  attachments: NoticeAttachment[]
}

interface FoldedPermission {
  requestId: string
  runId: string
  toolCallId: string | null // The `id` of the tool call.
  title: string
  effects: string[] // Kinds of action it asks for.
  time: number
  decision: PermissionDecision | null // null while it waits.
  by: string | null // Who answered.
  always?: true // Set when the user chose to always allow it.
}

interface FoldedCompaction {
  throughMessageId: string // The last message the summary covers.
  summary: Inline
  seq: number // Order within the conversation.
  time: number
}

interface FoldedHandle {
  name: number // The number after `#`.
  source: HandleSourceRef // What it points to.
  label: string
  file: string | null // Path of its content, when it is a file.
  from: string | null // Who gave it.
  note: string | null // What was said about it.
  openedAt: number
}

interface FoldedUserMessage {
  role: 'user' // `user` also when an extension sent it, see `source`.
  id: string
  seq: number // Order within the conversation.
  time: number
  branchId: string
  content: Inline
  attachments: Attachment[]
  source: string // `user`, `task`, `ext:<id>`, `job:<id>` or `session:<id>`.
  origin: SessionOrigin // Where it first came from.
  queuedFor?: string // The turn it waits for.
  hops?: number // How many conversations woke each other to get here.
  held?: true // Waits until the user speaks.
  deleted: boolean
}

interface FoldedAssistantMessage {
  role: 'assistant'
  id: string // The same as the `runId` of the turn.
  seq: number // Order within the conversation.
  time: number
  branchId: string
  userMessageId: string // The message it answers.
  origin: SessionOrigin // Where the message it answers first came from.
  providerId: string
  modelId: string
  modelSwap?: ModelSwap // Set when an extension changed the model.
  withoutExtensions?: string[] // Extensions that did not answer in time and had no effect.
  environmentBlocks: TurnBlock[] // Texts that went with this turn because they were new.
  environmentTurn?: TurnBlock[] // All texts of that kind at this time.
  status: AssistantStatus
  parts: FoldedPart[] // Text, thoughts and tool calls in order.
  usage: Usage | null // null when nothing was counted.
  finish?: RequestFinish // How the last request ended.
  requests: number // How many times the model was asked.
  readThrough: number[] // For each request, how far the conversation was read.
  error: { name: string; message: string; time?: number } | null
  rejectedReason: string | null // Set when an extension refused the turn.
  deleted: boolean
}

interface TaskOpen {
  calls: CallFact[] // Tools running in the background.
  names: OpenName[] // Items that can be read or written as `#name`.
}

interface TaskMemory {
  system: SystemSegment[]
  turn: TurnBlock[]
}

type SessionKind = 'chat' | 'coding' | 'project'

interface SessionChannel {
  id: string // Which chat app.
  peer: SessionChannelPeer // Who is on the other side.
}

type ThinkingLevel = 'off' | 'on' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

// compose: the texts of onething and the extensions together. replace: only `text`.
type SystemPromptMode = { mode: 'compose' } | { mode: 'replace'; text: string }

interface SessionOrigin {
  sessionId: string
  messageId: string
}

type FoldedSettings = Record<string, FoldedSetting>

interface FoldedExit {
  ok: boolean // false when it was given up.
  summary: string
  by: 'agent' | 'user'
  time: number
}

type NoticeKind = 'reply' | 'permission' | 'status' | 'file'

interface NoticeFrom {
  sessionId: string // The conversation it came from.
  runId: string | null // null when it did not come from a turn.
  by: 'core' | `ext:${string}` // `ext:<id>` for an extension.
  title?: string
}

interface NoticeAttachment {
  path: string
  name: string
  mime: string
  bytes: number
}

type PermissionDecision = 'allow' | 'deny'

// `api.sessions.textOf(sessionId, value)` gives the string.
type Inline = string | { ref: Ref }

interface HandleSourceRef {
  kind: string // Such as the output of a command.
  ref: string // Its name within that kind.
}

interface Attachment {
  path: string // Where the file is. It is not copied, so it can be gone.
  name: string
  mime: string
  bytes: number
  sha256: string // Of the content when it was added.
}

interface ModelSwap {
  by: string // The extension that changed it.
  instead: ModelChoice // What would have been used.
}

interface TurnBlock {
  key: string // Any name, unique within the extension.
  text: Inline
}

type AssistantStatus = 'streaming' | 'completed' | 'failed' | 'aborted' | 'rejected'

type FoldedPart =
  | {
      kind: 'text' | 'reasoning'
      requestIndex: number // Which request of the turn.
      content: Inline | Ref
      annotations?: Record<string, unknown> // Extra data of the provider or an extension.
      truncated: boolean // true when the answer broke off here.
    }
  | {
      kind: 'image'
      requestIndex: number // Which request of the turn.
      content: Inline | Ref
      annotations?: Record<string, unknown> // Extra data of the provider or an extension.
      truncated: boolean // true when the answer broke off here.
    }
  | {
      kind: 'tool'
      requestIndex: number // Which request of the turn.
      id: string // The id of the call.
      toolId: string
      args: unknown // What the model gave.
      ranBy?: string // Name of the provider that ran this tool by itself. Missing when onething ran it.
      startedAt: number
      endedAt?: number // Missing while it runs.
      status: 'pending' | 'done' // `pending` while it runs.
      ok?: boolean // false when it failed.
      result?: ToolResult
      decision?: PermissionDecision // Set when permission was needed or it was blocked.
    }

interface Usage {
  inputTokens: number // All input, the cached part included.
  outputTokens: number // All output, thinking included.
  cachedInputTokens?: number // Part of `inputTokens` read from the cache.
  cacheWriteInputTokens?: number // Part of `inputTokens` written to the cache.
  reasoningTokens?: number // Part of `outputTokens` spent on thinking.
}

type RequestFinish = 'stop' | 'tool_calls' | 'length' | 'error'

interface CallFact {
  number: number // Shown as `#number`.
  label: string // Such as the command.
  toolId: string
  state: 'running' | 'queued' | 'ended'
  runningMinutes: number | null // null when it is not running.
  ending: string | null // How it ended, null before that.
}

interface OpenName {
  name: string // Without `#`.
  label: string // What it is.
  read: boolean // The model can read it.
  write: boolean // The model can write to it.
  state: string | null // Such as whether a thread has ended.
}

interface SystemSegment {
  id: string // Any name, unique within the extension.
  text: string
  order?: number // Smaller comes first. Default 500, after the texts of onething.
}

interface SessionChannelPeer {
  kind: 'user' | 'group'
  id: string
  name?: string
}

interface FoldedSetting {
  value: unknown
  by: SettingBy // `creation-default` when it was filled in at the start.
}

// Points to saved content.
interface Ref {
  hash: string // Its name.
  bytes: number
  mime?: string
}

interface ModelChoice {
  providerId: string
  modelId: string
}

type SettingBy = 'user' | 'creation-default'
```
