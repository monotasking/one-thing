# manifest

- `defineExtension({ manifest, activate })` from `@onething/extension-sdk` is the default export of `extension.ts`. `z` comes from the same package.
- `family`, `settings.scope` and `settings.migrate` do nothing for an extension in a folder. Leave them out. `settings.scope: 'space'` is refused.
- `stages` only sets the order between extensions. It is not needed to use a moment.
- Every setting needs `.default(...)` or `.optional()`. `.meta({ title, description })` gives the words the user sees.
- `provides` is for an extension that adds a provider and only has to run while it is used. See `extension api providers`.
- `replaces` turns a whole built-in extension off and does its work here instead. The user is asked first, and it comes back when this extension is turned off. Until the user agrees nothing in `extension.ts` runs. It cannot be used together with `provides`.
- Can be replaced: `auto-title` (names new conversations), `project-instructions` (reads `AGENTS.md` of the project), `tool-review` (lets a model check commands before they run). What the interface of onething depends on cannot, enabling says why. To compact the history another way use `api.stages.answer('compact', …)`, not `replaces`.
- When two extensions replace the same one, the one enabled last wins and the other one stops.
- `api.settings` throws when the manifest has no `settings`. `api.secrets.get` throws for a name that is not in `secrets`.

# moments

- `api.stages.transform(moment, handler)` returns only the fields to change, or nothing. `api.stages.observe(moment, handler)` looks and holds nothing up. A handler gets the data, then a `StageContext`. The session id is always in the second one.
- `api.stages.answer(moment, handler)` does that step instead of onething. Only `compact` has it. One extension does it at a time: one with a matching `when` first, then the one enabled last, then onething itself.
- All three take options before the handler. `{ when: { provider: 'my-api' } }` limits it to turns that use a model of that provider, and it ends by itself when the user picks another one. For `contribute` the model the user picked counts, not one set by an extension.
- A returned field replaces the whole field. To change one part of `params` or `override`, spread the old value: `{ params: { ...params, temperature: 0 } }`. Fields marked "adds to what is there" take an array that is appended. `replace` and `annotations` are merged by key.
- When two extensions return the same field of the same moment, the turn fails and names both. For `replace` and `annotations` this counts per key. Fields that add never clash. In `contribute` nothing clashes: extensions apply in the order they were installed, the later one wins.
- A field that is not in "Can return" drops everything this handler returned.
- Three failures in a row, running out of time included: for `toolCall.before` and `toolCall.after` the handler rests for one minute, and a resting `toolCall.before` still blocks every tool. For every other moment the extension is stopped until its files change or the user turns it on again.

# contribute

For what holds for a whole conversation. Asked when something it is given has changed, not on every message: the answer is kept and used for every turn. When the answer depends on anything else, such as a file, the time or a value kept in the extension, call `api.sessions.invalidate()` when that changes. Do not call it inside this handler, that throws. It goes over what the user picked, and the user sees which extension did it. Removing a tool does not forbid an action, because another tool can do the same: use `toolCall.before` for that.

# turnSetup

Once for each turn, before the first request. For what depends on this one message.

# compact

The history is about to get too long, or the user pressed the button for it. Return the summary and the last message it stands for: everything up to that message is replaced by the summary, for good. `throughMessageId` has to be one of `landable`. Return nothing to leave the history as it is, for example because the provider keeps its own; the button then tells the user who manages the history. Failing ends the turn, nobody else is tried. Without `when` it takes over every conversation, so the user is asked once more and it has no effect until then.

# view

Before every request of a turn, also after each round of tools. It sees the history after it was compacted. Messages can be hidden or get other content. They cannot be added, moved or given another role. `hide` and `replace` only hold for this request, so return them every time. Keep a `tool_use` part and its `tool_result` together.

# request.before

Every request of a turn. Too short for anything that waits.

# request.after

Every request, also those of `api.models` and of onething itself, such as making a title. `purpose` tells them apart.

# part.chunk

Every piece as it arrives, up to hundreds in one answer. Not for `api.models`.

# part.end

A finished piece of the answer, before it is saved. What is returned is what the user sees and what the model reads later.

# toolCall.before

A tool is about to run, before the user is asked for permission. It can only block. To change the arguments, block and say in `reason` what to do instead. When `veto` is already set by another extension, return nothing.

# toolCall.after

A tool has finished, before the model reads the result.

# messages

What goes to a model: `view`, `compact`, `api.models` and `api.providers` use the same messages.

# settle

The turn is over, however it ended.

# sessions

- Session ids come from the second argument of a handler, from `ctx` of a command, from `list()` or from `create()`. An unknown id throws.
- After "try again" or "edit and send" a conversation has several branches. `messagesOnBranch(id)` gives what the user sees now. `get(id).messages` has all branches mixed.
- Times are milliseconds since 1970.
- `create`: without `kind` it is `coding` when `workdir` or `parentSessionId` is given, otherwise `chat`. `coding` needs `workdir`, except for a thread. `chat` must not have one. `project` can have either.
- `send` waits until the message is saved, not for the answer. Wait for `settle` with the same `runId`, then read `lastAssistantText`. A message sent while a turn runs either joins that turn (`steered`) or starts its own turn afterwards (`queued`).
- `send` costs the user money, and what needs permission still asks the user.
- Do not `send` from `settle` without a condition that ends it: the answer settles again.

# conversation

- What the user sees now is `api.sessions.messagesOnBranch(id)`. In `get(id).messages` all branches are mixed.
- A turn is one assistant message. Its `parts` hold the texts, thoughts and tool calls with their results, in order. `requestIndex` tells which answer of the model a part came from.
- Times are milliseconds since 1970.

# models

- Every call costs the user money, also without a `sessionId`.
- Give `providerId` and `modelId`, or `sessionId` to use the model of that conversation.
- Tools are not run. Run the call yourself, then ask again with a `tool_use` part and a `tool_result` part added in one `assistant` message.
- `stream` gives `text` and `thinking` as they arrive, then the calls, then one `end`. Leaving the loop or aborting `signal` stops the request.
- A failure throws, with `status` when the provider gave one. `stream` gives what had arrived first.

# providers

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

# basics

- Handlers, timers and child processes end when the extension stops. A server or file that was opened is closed in `api.onDispose`.
- `api.storage` needs `storage: { kinds: ['truth'] }` in the manifest, with every kind that is used. Do not write into the folder of the extension: a change there restarts it.
- Names in `api.storage` are made of letters, digits, `.`, `_` and `-`, each part starting with a letter or digit. `/` makes folders.
- Two writes to one file at the same time can land in the wrong order. Read once in `activate`, keep the value in memory, and start a write when the one before has finished.

# example manifest

```ts
import { defineExtension, z } from '@onething/extension-sdk'

export default defineExtension({
  manifest: {
    id: 'rain', name: 'Rain', version: '1.0.0', description: 'Says at the start of a conversation whether it will rain',
    settings: { version: 1, schema: z.object({ city: z.string().default('Beijing').meta({ title: 'City' }), remind: z.boolean().default(true).meta({ title: 'Remind me' }) }) },
    secrets: [{ name: 'RAIN_KEY', title: 'Weather key', description: 'From the account page of the weather service' }],
  },
  activate(api) {
    api.stages.transform('turnSetup', async ({ isFirstInSession }) => {
      const { city, remind } = api.settings.get()
      if (!isFirstInSession || !remind) return
      const key = await api.secrets.get('RAIN_KEY')
      return { promptEphemeral: [{ key: 'rain', text: key === null ? 'The weather key is missing.' : `City: ${city}` }] }
    })
  },
})
```

Names conversations another way. The built-in one is off while this runs:

```ts
import { defineExtension } from '@onething/extension-sdk'

export default defineExtension({
  manifest: { id: 'my-title', name: 'My titles', version: '1.0.0', description: 'Names a conversation after the first line of its first message', replaces: ['auto-title'] },
  activate(api) {
    api.stages.transform('turnSetup', async ({ isFirstInSession, userMessage }, { sessionId }) => {
      if (!isFirstInSession) return
      const title = (await api.sessions.textOf(sessionId, userMessage.content)).split('\n')[0].slice(0, 30).trim()
      if (title !== '') await api.sessions.rename(sessionId, title)
    })
  },
})
```

# example sessions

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

# example models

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

# example providers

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

# example basics

`snap save <name>` keeps the uncommitted changes of a git folder, `snap list` and `snap drop <name>` manage them.

```ts
import { defineExtension } from '@onething/extension-sdk'

export default defineExtension({
  manifest: { id: 'snap', name: 'Snap', version: '1.0.0', description: 'Keeps uncommitted changes under a name', storage: { kinds: ['truth'] } },
  activate(api) {
    const say = (stdout: string) => ({ stdout: `${stdout}\n`, stderr: '', exitCode: 0 })
    const fail = (stderr: string) => ({ stdout: '', stderr: `${stderr}\n`, exitCode: 1 })
    api.commands.register({ name: 'snap', run: async ({ args: [action, name] }, ctx) => {
      if (action === 'list') return say((await api.storage.list('truth')).join('\n'))
      if (!name || (action !== 'save' && action !== 'drop')) return fail('snap save <name> | snap list | snap drop <name>')
      if (action === 'drop') {
        if (!await ctx.ask({ kind: 'snap_drop', title: `Delete the snapshot ${name}` })) return fail('The user refused.')
        await api.storage.remove('truth', `${name}.patch`)
        return say(`Deleted ${name}`)
      }
      if (ctx.workdir === null) return fail('This conversation has no folder.')
      const diff = await api.process.run('git', ['diff', 'HEAD'], { cwd: ctx.workdir })
      if (diff.exitCode !== 0) return fail(diff.startError ?? diff.stderr)
      return say(await api.storage.writeText('truth', `${name}.patch`, diff.stdout))
    } })
  },
})
```

## ExtensionDefinition
- `activate`: Runs when the extension starts. Register everything here. Throwing here means it does not start.
- plain: manifest

## ExtensionApi
- `id`: The `id` of the manifest.
- `secrets.get`: null until the user has filled it in. Filling it in restarts the extension. Never print it.
- `provider.answer`: Answers the requests for the provider in `provides`. The function it returns takes it away.
- `providers.register`: Adds a provider to the model menu. The function it returns takes it away.
- `commands.register`: Adds a command to bash in every conversation. The function it returns takes it away.
- `process.run`: Runs a program without a shell and waits. No stdin. A failure is in the result, it does not throw.
- `process.run.options.cwd`: Default: the folder onething runs in. Give one.
- `process.run.options.env`: Added to the environment of onething.
- `process.run.options.timeoutMs`: Default 30000. Then it is killed.
- `onDispose`: Runs when the extension stops or restarts.
- plain: settings, secrets, stages, sessions, models, providers, provider, log, commands, storage, process, extensions

## ExtensionManifest
- `id`: Same as the folder. Lowercase letters, digits and hyphens, starting with a letter.
- `name`: What the user sees.
- `family`: No effect here.
- `description`: One sentence for the user: what it does.
- `dependencies`: Ids of extensions that must be running first. Without them this one does not start.
- `stages`: Order between extensions, per moment.
- `stages.settings`: Not available here.
- `stages.memory`: Not available here.
- `requires`: Leave out. For features only some builds of onething have.
- `storage`: Needed for `api.storage`.
- `settings`: What the user can change, shown in Settings.
- `secrets`: Keys the user fills in, shown in Settings.
- `provides`: What is there also while the extension is stopped.
- `provides.provider`: A provider for the model menu, answered with `api.provider.answer`.
- `replaces`: Ids of built-in extensions that stop while this one is enabled.
- plain: version, stages.contribute, stages.turnSetup, stages.compact, stages.view, stages.request.before, stages.request.after, stages.part.chunk, stages.part.end, stages.toolCall.before, stages.toolCall.after, stages.settle

## ExtensionSettings
- `get`: The latest values, defaults filled in.
- `patch`: Changes only the given keys. Refused when it does not fit the schema.
- `onChange`: `keys` are the ones that changed. The function it returns stops it.

## StageOrder
- `before`: Ids of extensions that run after this one.
- `after`: Ids of extensions that run before this one.

## ExtensionStorageSpec
- `kinds`: Every kind used with `api.storage`.

## ExtensionSettingsSpec
- `version`: Write 1.
- `scope`: Leave out. `space` is refused.
- `schema`: `z.object({ ... })`, each field with `.default(...)`.
- `migrate`: No effect here.

## ExtensionSecretSpec
- `name`: Letters, digits and `_`, not starting with a digit.
- `title`: What the user sees.
- `description`: Where to get it.

## ExtensionStorageKind
truth: cannot be made again. derived: can be made again. placed: own folder directly in the data folder, for files the user looks for.

## ExtensionStages
- `transform`: Not for moments that only observe, that throws. The function it returns stops it.
- `observe`: One at a time and in order for each extension.
- `answer`: The function it returns gives the step back.

## AnswerOptions
- `at`: 0 to 1: how full the context window has to be, default 0.8. null means only when the user asks.
- `when`: As in `RegisterOptions`.
- `when.provider`: The id of a provider.

## StageAnswers
- `compact.answer`: Or nothing, then the history stays as it is.
- plain: compact, compact.options, compact.options.at

## RegisterOptions
- `when`: Leave out for every conversation.
- `when.provider`: The id of a provider.

## Compact
- `trigger`: `manual` when the user pressed the button.
- `messages`: The history as the model would get it now.
- `landable`: Ids of messages a summary may end at, oldest first. Empty when there is nothing to compact.
- `usedTokens`: Of the whole request, counted by onething.
- plain: branchId, contextWindow, maxOutputTokens, providerId, modelId

## Compaction
- `throughMessageId`: The last message the summary stands for.
- `summary`: What the model reads instead.

## Patch
All fields listed under "Can return" for that moment, each optional.

## ContributeStage
- `ext`: What this extension saved in the conversation. Empty, there is no way to save there yet.
- `own`: What the user picked by hand, such as `model`, `thinking`, `tools`. Missing when not picked.
- `settings`: As it is without extensions from folders.
- `tools`: Only to return.
- `model`: Only to return. Ignored when the model is not in the list.
- `thinking`: Only to return. Ignored when the model does not have this level.
- `values`: Only to return. Today one key works: `{ skills: ['name'] }`.
- `system`: Only to return. Instructions for the whole conversation.
- `turn`: Only to return. Goes with the messages, for what can change during the conversation.
- plain: identity

## TurnSetup
- `userMessage.source`: `user` when the user wrote it. Otherwise `task`, `ext:<id>`, `job:<id>` or `session:<id>`.
- `task`: The conversation at this moment: settings, tools, texts.
- `override`: Another model or system prompt for this turn only.
- `askPolicy`: How long a permission question waits.
- `reject`: Refuses the turn. `by` is the id of the extension, the user sees `reason`.
- `promptEphemeral`: Text the model reads in this turn only. It is not saved.
- plain: runId, sessionId, branchId, userMessage, userMessage.id, userMessage.content, isFirstInSession, reject.by, reject.reason

## View
- `messages`: What the model is about to read, oldest first. Images are already loaded.
- `hide`: Message ids.
- `replace`: New content by message id. All parts, not only the changed ones.
- plain: runId

## RequestBefore
- `inputTokens`: Estimated size of this request, corrected with the size the model reported last time.
- `index`: 0 for the first request of the turn.
- plain: runId, providerId, modelId, system, messages, tools, params

## RequestAfter
- `runId`: Empty when it was not part of a turn.
- `index`: 0 for the first request of the turn. -1 when it was not part of a turn.
- `purpose`: `turn` for the answer in a conversation. Otherwise the word given to `api.models`.
- `usage`: Zeros when `error` is set.
- plain: providerId, modelId, params, finish, error, error.name, error.message

## PartChunk
- `requestIndex`: Which request of the turn.
- `partIndex`: Which piece of that answer.
- `kind`: `tool_input` is the JSON of the arguments being written.
- `text`: Only the new text, not everything so far.
- `seq`: Counts the chunks of one piece.
- plain: runId

## PartEnd
- `raw`: As the model gave it.
- `content`: What will be saved. Return a string.
- `annotations`: Extra data saved with the piece. `signature`, `encryptedContent` and `thoughtSignature` belong to the provider, leave them.
- plain: runId, requestIndex, partIndex, kind

## ToolCallBefore
- `id`: Same in `toolCall.after`.
- `toolId`: Such as `bash`, `read`, `edit`, `write`.
- `args`: What the model gave, `extension api tools` lists them. For `bash`: `{ command }`.
- `veto`: `by` is the id of the extension. The model reads `reason`.
- plain: runId, veto.by, veto.reason

## ToolCallAfter
- `id`: Same as in `toolCall.before`.
- `effects`: Kinds of action that were allowed for this call.
- `decision`: `deny` when it was blocked or refused.
- `result`: What the model will read. A returned one replaces it whole.
- `ok`: false when it failed. It can be turned around.
- `notes`: Texts added below the result. Not added when the result is `{ ref }`.
- plain: runId, toolId, args

## Settle
- `outcome`: `aborted` when it was stopped, `rejected` when an extension refused the turn.
- `lastAssistantText`: null when there is no answer.
- `usage`: All requests of the turn together.
- `requests`: How many times the model was asked.
- plain: runId

## StageContext
- `signal`: Aborted when the user stops the turn or time is up. Pass it on to `fetch`.
- `spaceId`: `default` unless the user made more spaces.
- `runId`: null in `contribute`.
- plain: sessionId

## TaskIdentity
- `id`: The session id.
- `parentId`: Set for a thread: the session it belongs to.
- `ordinal`: Number of the thread in its parent, from 1.
- `channel`: Set when it comes from a chat app such as WeChat.
- plain: spaceId, kind

## TaskSettings
- `workdir`: null for a chat without a folder.
- `yolo`: true when nothing is asked, everything is allowed.
- `thinking`: null when nothing was chosen, then the provider decides.
- `executor`: What runs the turn, normally `local`.
- `flags`: Switches of built-in extensions.
- `tools`: Ids of the tools the model has, as in `toolId`.
- `toolNames`: The same as it was picked: tool ids and names of sets.
- `values`: Settings of built-in extensions, such as `skills`. null when not set.
- plain: providerId, modelId, systemPrompt

## ToolsChange
Tool ids or names of sets.
- `set`: Replaces all. Then `add`, then `remove`.
- plain: add, remove

## ModelChoice
- plain: providerId, modelId

## SystemSegment
- `id`: Any name, unique within the extension.
- `order`: Smaller comes first. Default 500, after the texts of onething.
- plain: text

## TurnBlock
- `key`: Any name, unique within the extension.
- plain: text

## Inline
- plain: ref
`api.sessions.textOf(sessionId, value)` gives the string.

## Ref
Points to saved content.
- `hash`: Its name.
- plain: bytes, mime

## SessionTask
- `open`: What the conversation has at hand: calls in the background, numbered items.
- `memory`: The texts the model gets.
- `ext`: Data of extensions, by id.
- `inputsHash`: Changes when anything here changes.
- plain: identity, settings

## TurnOverride
- `systemPrompt`: `{ mode: 'replace', text }` uses only this text.
- plain: providerId, modelId

## AskPolicy
- `wait`: Milliseconds, then it counts as no. Normally `forever`.
- `unanswered`: No effect yet. Copy the old value.

## SystemPromptMode
compose: the texts of onething and the extensions together. replace: only `text`.
- plain: mode, text

## ModelMessage
- `id`: Any unique string in messages you make yourself.
- `role`: Results of tools are in `assistant`, next to their call. `system` is a note of onething between two messages.
- plain: content

## ModelContentPart
- `signature`: From the provider. Send it back unchanged with the thought.
- `encryptedContent`: As `signature`.
- `thoughtSignature`: As `signature`.
- `id`: The id of the call.
- `name`: The name of the tool.
- `input`: The arguments.
- `toolUseId`: The `id` of the call it answers.
- `isError`: true when the tool failed.
- `media`: Images and documents the tool gave, next to the text in `content`.
- plain: kind, text, content

## ModelMedia
- `data`: Base64, without `data:` in front.
- `mime`: Such as `image/png` or `application/pdf`.
- plain: kind, name

## ToolSpec
- `inputSchema`: JSON Schema.
- `origin`: Who added the tool. Do not send it to a provider.
- plain: name, description

## OfferedTool
- `inputSchema`: JSON Schema, `{ type: 'object', properties }`.
- plain: name, description

## RequestParams
- `maxTokens`: Limit for the answer.
- `thinking`: One of the levels of the model.
- `extra`: Added to the request as it is, for what only this provider knows.
- plain: temperature

## Usage
- `inputTokens`: All input, the cached part included.
- `outputTokens`: All output, thinking included.
- `cachedInputTokens`: Part of `inputTokens` read from the cache.
- `cacheWriteInputTokens`: Part of `inputTokens` written to the cache.
- `reasoningTokens`: Part of `outputTokens` spent on thinking.

## ToolResult
- `text`: What the model reads.
- `fullBytes`: Size before it was cut. Missing when nothing was cut.
- `read`: Set when a numbered item was read: how far.
- `media`: Images and documents.
- `ref`: The whole result, when it is long.

## ToolMedia
- `ref`: The content.
- `pages`: Pages of a document.
- `cardOnly`: Shown to the user, not given to the model.
- plain: name

## HandleRead
- `handle`: The number after `#`.
- `through`: Read up to here.

## TaskOpen
- `calls`: Tools running in the background.
- `names`: Items that can be read or written as `#name`.

## TaskMemory
- plain: system, turn

## CallFact
- `number`: Shown as `#number`.
- `label`: Such as the command.
- `runningMinutes`: null when it is not running.
- `ending`: How it ended, null before that.
- plain: toolId, state

## OpenName
- `name`: Without `#`.
- `label`: What it is.
- `read`: The model can read it.
- `write`: The model can write to it.
- `state`: Such as whether a thread has ended.

## SessionChannel
- `id`: Which chat app.
- `peer`: Who is on the other side.

## SessionChannelPeer
- plain: kind, id, name

## ExtensionSessions
- `get`: Everything saved in the conversation. Large, use a smaller one when it is enough.
- `task`: Settings, tools and texts as they are now.
- `status`: Whether a turn is running, how the last one ended.
- `children`: The threads of a project, in order.
- `list`: All conversations, archived ones too, deleted ones not.
- `invalidate`: Asks `contribute` again, without an id for all conversations. Not inside `contribute`.
- `messagesOnBranch`: What the user sees now, oldest first. A `branchId` gives that branch.
- `countTokens`: How many tokens a request with these messages has, the instructions included. For the model of the conversation, or the given one.
- `textOf`: The string of an `Inline`.
- `create`: Shows up in the list of the user. No turn starts yet.
- `create.input.id`: Leave out, one is made.
- `create.input.workdir`: An absolute path that exists. A thread takes it from its parent.
- `create.input.parentSessionId`: Makes a thread of this project or coding session.
- `create.input.settings`: Such as `{ model: { providerId, modelId }, thinking, yolo, tools }`. A wrong one refuses the whole call.
- `send`: Sends a message as this extension and starts a turn. Not as the user.
- `send.options.clipAs`: Saves the text as a numbered item with this name when it is long.
- `send.runId`: The turn that answers it, same as `runId` in `settle`.
- `send.steered`: true when it joined the turn that is running.
- `send.queued`: true when its turn starts after the running one.
- `send.held`: No turn starts: conversations have woken each other 10 times without the user. The user has to speak first.
- `stop`: Ends the running turn. false when none was running.
- `notify`: A notice in the conversation. The model reads it in the next turn, no turn starts.
- `notify.notice.attachments`: Files on this machine, up to 20 MB each.
- `notify.notice.attachments.path`: Absolute.
- `notify.notice.attachments.name`: Default: the file name.
- `notify.notice.attachments.mime`: Default `application/octet-stream`.
- plain: list.filter.spaceId, spaceOf, create.input.kind, create.input.spaceId, create.input.title, create.id, send.messageId, rename, notify.notice.text

## SessionStatus
- `runningBranches`: Ids of the branches that are running.
- `pendingPermissions`: Questions waiting for the user.
- `lastRunOutcome`: null when there was no turn yet.
- plain: running

## SessionCard
- `title`: null until it has one.
- `parentSessionId`: Set for a thread.
- `ordinal`: Number of the thread in its parent.
- `channel`: Set when it comes from a chat app.
- `providerId`: What was picked, null when nothing was.
- `modelId`: As `providerId`.
- `updatedAt`: Anything happened. For sorting use `lastUserMessageAt`.
- `lastSeq`: Grows with everything saved.
- `lastProviderId`: What the last turn really used.
- `lastModelId`: As `lastProviderId`.
- `lastUserMessageAt`: The last message sent to it.
- `match`: Not set here, only in searches of the app.
- plain: id, kind, spaceId, workdir, channel.id, channel.peer, channel.peer.kind, channel.peer.id, channel.peer.name, pinned, archived, deleted, createdAt, match.tier, match.ranges, match.ranges.start, match.ranges.end

## FoldedSession
- `branches`: By id. The first one is `main`.
- `currentBranchId`: The one the user sees.
- `messages`: All branches mixed, deleted ones too.
- `permissions`: Questions asked, with their answers.
- `compactions`: Summaries that replaced older messages for the model.
- `handles`: Numbered items, by number.
- `readThrough`: How far each numbered item was read.
- `ext`: Data of extensions, by id.
- `lastSeq`: Grows with everything saved.
- plain: meta, notices

## FoldedMeta
- `parentSessionId`: Set for a thread.
- `ordinal`: Number of the thread in its parent.
- `channel`: Set when it comes from a chat app.
- `origin`: The message that led to this conversation.
- `settings`: Only what was picked. `api.sessions.task` gives what is used.
- `loadedTools`: Tools the model loaded when it needed them.
- `exit`: Set when a thread is finished.
- `lastUserMessageAt`: The last message sent to it.
- `ledgerVersion`: Format of the saved file.
- plain: id, kind, spaceId, title, pinned, archived, deleted, createdAt, updatedAt

## FoldedSetting
- `by`: `creation-default` when it was filled in at the start.
- plain: value

## FoldedExit
- `ok`: false when it was given up.
- plain: summary, by, time

## FoldedBranch
- `parentBranchId`: null for `main`.
- `fromMessageId`: The last message it shares with its parent. null when it starts empty.
- `aside`: Set while it has never been the one the user sees.
- plain: id, title

## FoldedUserMessage
- `role`: `user` also when an extension sent it, see `source`.
- `seq`: Order within the conversation.
- `source`: `user`, `task`, `ext:<id>`, `job:<id>` or `session:<id>`.
- `origin`: Where it first came from.
- `queuedFor`: The turn it waits for.
- `hops`: How many conversations woke each other to get here.
- `held`: Waits until the user speaks.
- plain: id, time, branchId, content, attachments, deleted

## FoldedAssistantMessage
- `id`: The same as the `runId` of the turn.
- `seq`: Order within the conversation.
- `userMessageId`: The message it answers.
- `origin`: Where the message it answers first came from.
- `modelSwap`: Set when an extension changed the model.
- `withoutExtensions`: Extensions that did not answer in time and had no effect.
- `environmentBlocks`: Texts that went with this turn because they were new.
- `environmentTurn`: All texts of that kind at this time.
- `parts`: Text, thoughts and tool calls in order.
- `usage`: null when nothing was counted.
- `finish`: How the last request ended.
- `requests`: How many times the model was asked.
- `readThrough`: For each request, how far the conversation was read.
- `rejectedReason`: Set when an extension refused the turn.
- plain: role, time, branchId, providerId, modelId, status, error, error.name, error.message, error.time, deleted

## FoldedPart
- `requestIndex`: Which request of the turn.
- `annotations`: Extra data of the provider or an extension.
- `truncated`: true when the answer broke off here.
- `id`: The id of the call.
- `args`: What the model gave.
- `ranBy`: Name of the provider that ran this tool by itself. Missing when onething ran it.
- `endedAt`: Missing while it runs.
- `status`: `pending` while it runs.
- `ok`: false when it failed.
- `decision`: Set when permission was needed or it was blocked.
- plain: kind, content, toolId, startedAt, result

## FoldedNotice
- `seq`: Order within the conversation.
- `kind`: `status` for those of `notify`.
- `requestId`: The permission question it is about.
- `effects`: What that question asks for.
- plain: id, time, branchId, from, text, attachments

## NoticeFrom
- `sessionId`: The conversation it came from.
- `runId`: null when it did not come from a turn.
- `by`: `ext:<id>` for an extension.
- plain: title

## NoticeAttachment
- plain: path, name, mime, bytes

## FoldedPermission
- `toolCallId`: The `id` of the tool call.
- `effects`: Kinds of action it asks for.
- `decision`: null while it waits.
- `by`: Who answered.
- `always`: Set when the user chose to always allow it.
- plain: requestId, runId, title, time

## FoldedCompaction
- `throughMessageId`: The last message the summary covers.
- `seq`: Order within the conversation.
- plain: summary, time

## FoldedHandle
- `name`: The number after `#`.
- `source`: What it points to.
- `file`: Path of its content, when it is a file.
- `from`: Who gave it.
- `note`: What was said about it.
- plain: label, openedAt

## HandleSourceRef
- `kind`: Such as the output of a command.
- `ref`: Its name within that kind.

## SessionOrigin
- plain: sessionId, messageId

## Attachment
- `path`: Where the file is. It is not copied, so it can be gone.
- `sha256`: Of the content when it was added.
- plain: name, mime, bytes

## ModelSwap
- `by`: The extension that changed it.
- `instead`: What would have been used.

## ExtensionModels
- `complete`: Answers at once.
- `stream`: Answers piece by piece.
- `list`: All models that can be used now, those of the default space without `where`.
- `list.where.sessionId`: Those of the space of this conversation.
- plain: list.where.spaceId

## CompletionInput
- `sessionId`: Uses the model of this conversation. Its messages are not sent, put what is needed in `messages`.
- `spaceId`: Default `default`. Whose keys are used.
- `providerId`: Goes before the one of `sessionId`.
- `modelId`: Goes before the one of `sessionId`.
- `purpose`: One word for what it is for. The costs are kept under it.
- `signal`: Aborting it stops the request.
- plain: system, messages, params, tools

## CompletionOnWire
- `text`: Without the thoughts.
- `toolCalls`: Not run.
- `toolCalls.id`: Use it as `toolUseId` in the result.
- `finish`: `length` when the limit was reached.
- plain: toolCalls.name, toolCalls.args, usage

## ModelEvent
- `text`: Only the new text, not everything so far.
- `id`: Use it as `toolUseId` in the result.
- `args`: Whole, as an object.
- `result`: What the tool gave back. `toolRan` only comes from a provider, `api.models.stream` never gives it.
- `ok`: false when the tool failed.
- `finish`: `tool_calls` when it wants a result, `length` when the limit was reached.
- plain: type, name, usage, usage.inputTokens, usage.outputTokens, usage.cachedInputTokens, usage.cacheWriteInputTokens, usage.reasoningTokens

## UsableModelOnWire
- `providerName`: What the user sees.
- `contextWindow`: Tokens it can read, 128000 when nobody said.
- `maxOutputTokens`: Tokens it can write.
- `images`: It can read images.
- `documents`: It can read PDF files.
- `tools`: It can call tools.
- plain: providerId, modelId, thinking

## ModelThinking
- `levels`: The ones it has. Only `off` when it cannot think.
- plain: default

## ModelProvider
- `stream`: Answers one request. For a provider that speaks none of the formats.
- `id`: Lowercase letters, digits and hyphens, starting with a letter. Not one that is taken.
- `name`: What the user sees.
- `needsKey`: Default true: the user puts a key in Settings, Models. With false it works at once and `apiKey` in `stream` is `''`.
- `baseUrl`: What comes before `/chat/completions`, `/responses`, `/v1/messages` or `/v1beta/models`.
- `format`: What it speaks. Most are `openai-chat`.
- `headers`: Added to every request. Only with the two `openai-` formats.
- plain: models

## ProvidedProviderGiven
- `id`: Lowercase letters, digits and hyphens, starting with a letter. Not one that is taken.
- `name`: What the user sees.
- `needsKey`: Default true: the user puts a key in Settings, Models. With false it works at once and `apiKey` is `''`.
- `models`: At least one. The menu shows these also while the extension is stopped.

## OfferedModelGiven
- `id`: The name the provider uses.
- `contextWindow`: Tokens it can read. Default 128000, shown as a guess.
- `maxOutputTokens`: Tokens it can write. Default 8192, shown as a guess.
- `price`: US dollars per million tokens. Left out: costs count as 0.
- `price.cacheRead`: Default: as `input`.
- `price.cacheWrite`: Default: as `input`.
- `price.longContext`: Other prices for the whole request when the input is long.
- `price.longContext.aboveInputTokens`: Used when the input has more tokens than this.
- `price.longContext.cacheRead`: Default: as `input` here.
- `price.longContext.cacheWrite`: Default: as `input` here.
- `thinking`: Leave out when it cannot think.
- `thinking.levels`: What the user can choose from.
- `thinking.default`: Must be in `levels`.
- `images`: true when it can read images. Default false.
- `documents`: true when it can read PDF files. Default false.
- `tools`: false when it cannot call tools. Default true.
- plain: price.input, price.output, price.longContext.input, price.longContext.output

## ModelRequest
- `signal`: Aborted when the user stops. Pass it on to `fetch`.
- `system`: The instructions. They are not in `messages`.
- `messages`: The whole conversation, oldest first.
- `tools`: Empty when there are none.
- `params`: Leave out of the request what is not set.
- `apiKey`: The key of the user. `''` with `needsKey: false`.
- `sessionId`: null when it belongs to no conversation.
- `branchId`: Set only for the answer in a conversation. null for a title, `api.models` and everything else.
- `purpose`: `turn` for the answer in a conversation, otherwise what it is for.
- plain: modelId

## ModelEventGiven
- `text`: Only the new text, not everything so far.
- `id`: Any unique string, the result comes back with it as `toolUseId`.
- `args`: Whole, as an object. Collect the pieces first.
- `result`: What the tool gave back.
- `ok`: false when the tool failed. Default true.
- `finish`: `length` when the limit was reached.
- `usage`: Leave it out when the provider does not tell, it counts as 0. Whole numbers.
- `usage.inputTokens`: All input, the cached part included.
- `usage.outputTokens`: All output, thinking included.
- plain: type, name, usage.cachedInputTokens, usage.cacheWriteInputTokens, usage.reasoningTokens

## ExtensionLog
All go to `extension log <id>`, `console.log` too.
- plain: debug, info, warn, error

## Command
- `name`: Lowercase letters, digits and `-`. Not one that is taken.
- `run`: Runs without a permission question. Use `ctx.ask` for what the user should decide.

## CommandRequest
- `args`: What came after the name, already split.
- `stdin`: What was piped in, `''` when nothing.
- plain: name

## CommandContext
- `signal`: Aborted when the user stops the turn.
- `ask`: Shows the user a question and waits. false when refused. When the user allows everything (`yolo`), true without asking.
- `ask.question.kind`: One word for what it is about.
- `ask.question.title`: What the user reads.
- `runId`: The turn it was called in.
- `callId`: The `id` of the bash call it was called in.
- `workdir`: The folder of the conversation, not where bash is after `cd`. null when it has none.
- plain: sessionId, spaceId

## CommandAnswerOnWire
- `stdout`: End it with a newline.
- `exitCode`: 0 when it worked.
- plain: stderr

## ExtensionStorage
- `ensureDir`: Makes the folder and gives its absolute path, for files you write yourself.
- `readJson`: null when it was never written.
- `writeText`: Gives the absolute path of the file.
- `remove`: A file or a whole folder. Fine when it is not there.
- `list`: Names in the top folder, sorted.
- plain: writeJson

## ProcessOutcomeOnWire
- `exitCode`: null when it was killed or did not start.
- `signal`: Set when it was killed.
- `stdout`: At most 64 MB, then it is killed.
- `stderr`: The first 64 KB.
- `startError`: Set when it could not start, such as no such program.
- plain: timedOut

## ExtensionCalls
- `has`: Whether that extension is running.
- `call`: Calls a function another extension offers. Extensions in folders cannot offer any yet.
- plain: call.options.signal
