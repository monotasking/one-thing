# sessions

Read, create, message, rename or stop conversations.

- Session ids come from the second argument of a handler, from `ctx` of a command, from `list()` or from `create()`. An unknown id throws.
- After "try again" or "edit and send" a conversation has several branches. `messagesOnBranch(id)` gives what the user sees now. `get(id).messages` has all branches mixed.
- Times are milliseconds since 1970.
- `create`: without `kind` it is `coding` when `workdir` or `parentSessionId` is given, otherwise `chat`. `coding` needs `workdir`, except for a thread. `chat` must not have one. `project` can have either.
- `send` waits until the message is saved, not for the answer. Wait for `settle` with the same `runId`, then read `lastAssistantText`. A message sent while a turn runs either joins that turn (`steered`) or starts its own turn afterwards (`queued`).
- `send` costs the user money, and what needs permission still asks the user.
- Do not `send` from `settle` without a condition that ends it: the answer settles again.

`FoldedSession`: see `extension api conversation`.
`SessionTask`: see `extension api conversation`.
`FoldedMessage`: see `extension api conversation`.
`ModelMessage`: see `extension api messages`.

```ts
interface ExtensionApi {
  sessions: ExtensionSessions
}

interface ExtensionSessions {
  get(sessionId: string): Promise<FoldedSession> // Everything saved in the conversation. Large, use a smaller one when it is enough.
  task(sessionId: string): Promise<SessionTask> // Settings, tools and texts as they are now.
  status(sessionId: string): Promise<SessionStatus> // Whether a turn is running, how the last one ended.
  children(sessionId: string): Promise<SessionCard[]> // The threads of a project, in order.
  list(filter?: { spaceId?: string }): Promise<SessionCard[]> // All conversations, archived ones too, deleted ones not.
  invalidate(sessionId?: string): void // Asks `contribute` again, without an id for all conversations. Not inside `contribute`.
  spaceOf(sessionId: string): Promise<string>
  messagesOnBranch(sessionId: string, branchId?: string): Promise<FoldedMessage[]> // What the user sees now, oldest first. A `branchId` gives that branch.
  countTokens(sessionId: string, messages: ModelMessage[], model?: ModelChoice): Promise<number> // How many tokens a request with these messages has, the instructions included. For the model of the conversation, or the given one.
  textOf(sessionId: string, content: Inline): Promise<string> // The string of an `Inline`.
  // Shows up in the list of the user. No turn starts yet.
  create(input: {
    id?: string // Leave out, one is made.
    kind?: 'chat' | 'coding' | 'project'
    spaceId?: string
    title?: string
    workdir?: string // An absolute path that exists. A thread takes it from its parent.
    parentSessionId?: string // Makes a thread of this project or coding session.
    settings?: Record<string, unknown> // Such as `{ model: { providerId, modelId }, thinking, yolo, tools }`. A wrong one refuses the whole call.
  }): Promise<{ id: string }>
  // Sends a message as this extension and starts a turn. Not as the user.
  send(sessionId: string, text: string, options?: {
    clipAs?: string // Saves the text as a numbered item with this name when it is long.
  }): Promise<
    | {
        messageId: string
        runId: string // The turn that answers it, same as `runId` in `settle`.
        steered: boolean // true when it joined the turn that is running.
        queued: boolean // true when its turn starts after the running one.
      }
    | {
        messageId: string
        held: true // No turn starts: conversations have woken each other 10 times without the user. The user has to speak first.
      }>
  rename(sessionId: string, title: string): Promise<void>
  stop(sessionId: string): Promise<boolean> // Ends the running turn. false when none was running.
  // A notice in the conversation. The model reads it in the next turn, no turn starts.
  notify(sessionId: string, notice: {
    text: string
    // Files on this machine, up to 20 MB each.
    attachments?: {
      path: string // Absolute.
      name?: string // Default: the file name.
      mime?: string // Default `application/octet-stream`.
    }[]
  }): Promise<void>
}

interface SessionStatus {
  running: boolean
  runningBranches: string[] // Ids of the branches that are running.
  pendingPermissions: number // Questions waiting for the user.
  lastRunOutcome: RunOutcome | null // null when there was no turn yet.
}

interface SessionCard {
  id: string
  kind: 'chat' | 'coding' | 'project'
  spaceId: string
  title: string | null // null until it has one.
  workdir: string | null
  parentSessionId: string | null // Set for a thread.
  ordinal: number | null // Number of the thread in its parent.
  channel: { id: string; peer: { kind: 'group' | 'user'; id: string; name?: string } } | null // Set when it comes from a chat app.
  providerId: string | null // What was picked, null when nothing was.
  modelId: string | null // As `providerId`.
  pinned: boolean
  archived: boolean
  deleted: boolean
  createdAt: number | null
  updatedAt: number | null // Anything happened. For sorting use `lastUserMessageAt`.
  lastSeq: number // Grows with everything saved.
  lastProviderId?: string | null // What the last turn really used.
  lastModelId?: string | null // As `lastProviderId`.
  lastUserMessageAt?: number | null // The last message sent to it.
  match?: { tier: 'char' | 'reading' | 'initial'; ranges: { start: number; end: number }[] } // Not set here, only in searches of the app.
}

interface ModelChoice {
  providerId: string
  modelId: string
}

// `api.sessions.textOf(sessionId, value)` gives the string.
type Inline = string | { ref: Ref }

type RunOutcome = 'completed' | 'failed' | 'aborted'

// Points to saved content.
interface Ref {
  hash: string // Its name.
  bytes: number
  mime?: string
}
```

## Example

`delegate <task>` in bash gives a task to a new conversation and prints its answer.

```ts
import { defineExtension } from '@onething/extension-sdk'

export default defineExtension({
  manifest: { id: 'delegate', name: 'Delegate', version: '1.0.0', description: 'Gives a task to a new conversation and waits for the answer' },
  activate(api) {
    const waiting = new Map<string, (answer: string) => void>()
    api.stages.observe('settle', async ({ runId, lastAssistantText }, { sessionId }) => {
      const done = waiting.get(runId)
      if (done === undefined) return
      waiting.delete(runId)
      done(lastAssistantText === null ? 'No answer.' : await api.sessions.textOf(sessionId, lastAssistantText))
    })
    api.commands.register({ name: 'delegate', run: async ({ args }, { workdir }) => {
      const { id } = await api.sessions.create({ title: 'Delegated', ...(workdir === null ? {} : { workdir }) })
      const sent = await api.sessions.send(id, args.join(' '))
      if ('held' in sent) return { stdout: '', stderr: 'The user has to speak first.\n', exitCode: 1 }
      const answer = await new Promise<string>((resolve) => { waiting.set(sent.runId, resolve) })
      return { stdout: `${answer}\n`, stderr: '', exitCode: 0 }
    } })
  },
})
```
