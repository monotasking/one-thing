---
name: extension-creator
description: Make onething do something by itself, or change how it works. Use when the user wants something to happen automatically, such as after every turn, before a tool runs or when a conversation starts, including only the first time each day, wants some actions blocked, wants a model provider added or other programs to use the models or conversations of onething, or wants one of their onething extensions changed. Something that happens at a clock time is an automation instead.
---
An extension is a folder in `{{dir}}` holding an `extension.ts`. It keeps running in the background and is called at fixed moments of a conversation. For something the user asks for by name, make a tool instead (tool-creator). When it needs both, put both in this one folder: see Both in one folder.

## Example

`{{dir}}/no-force-push/extension.ts`

```ts
import { defineExtension } from '@onething/extension-sdk'

export default defineExtension({
  manifest: { id: 'no-force-push', name: 'No force push', version: '1.0.0', description: 'Blocks git push --force' },
  activate(api) {
    api.stages.transform('toolCall.before', ({ toolId, args }) => {
      if (toolId !== 'bash' || !/\bgit\b.*\bpush\b.*(--force|-f)\b/.test((args as { command: string }).command)) return
      return { veto: { by: 'no-force-push', reason: 'Force pushing is not allowed here.' } }
    })
  },
})
```

- The folder name and `manifest.id` are the same: lowercase letters, digits and hyphens, starting with a letter.
- TypeScript runs as it is, nothing to build. Split it into more files with `import { x } from './other.js'`.
- Everything there is to use is on this page.
- Importable: `@onething/extension-sdk`, `@onething/contract/*`, `zod`, everything in Node. Install other packages with `npm install` in the folder.

## Moments

`api.stages.transform(moment, handler)` returns only the fields to change, or nothing. `api.stages.observe(moment, handler)` just looks. Handlers can be async and take two arguments: first the data of that moment, second `{ sessionId, spaceId, runId, signal }`. The session id is only in the second.

```ts
api.stages.observe('settle', async ({ outcome, lastAssistantText }, { sessionId }) => {
  if (outcome !== 'completed' || lastAssistantText === null) return
  const answer = await api.sessions.textOf(sessionId, lastAssistantText)
  api.log.info('answered', { answer })
})
```

| Moment | When | Data | `transform` can set |
| --- | --- | --- | --- |
| `contribute` | when something it is given has changed | `identity`, `settings` (`workdir`, `modelId`, `tools`), `own` (what the user picked) | `tools: { set, add, remove }`, `model: { providerId, modelId }`, `thinking`, `values: { skills: [name] }`, `system: [{ id, text }]`, `turn: [{ key, text }]` |
| `turnSetup` | a message starts a turn | `userMessage.content`, `userMessage.source` (`user` when the user wrote it), `isFirstInSession`, `task.settings.workdir` | `promptEphemeral: [{ key, text }]` adds text for this turn; `reject: { by, reason }` refuses the turn |
| `view` | before the model sees the history | `messages` | `hide`, `replace`, `compact` |
| `toolCall.before` | a tool is about to run | `toolId`, `args` | `veto: { by, reason }` |
| `toolCall.after` | a tool has finished | `toolId`, `args`, `result`, `ok` | `result`, `ok`, `notes: [text]` adds text after the result |
| `request.after` | the model has answered | `modelId`, `usage`, `error` | |
| `part.chunk` | a piece of the answer has arrived | `kind`, `text` | |
| `settle` | the turn is over | `outcome`: completed, failed, aborted or rejected; `lastAssistantText`, null when there is none | |

Use `contribute` for what holds for a whole conversation: its tools, its model, instructions. The answer is kept and used for every turn until the conversation's settings change, so it costs nothing per message. When the answer depends on something else, such as a file, the time or a value kept in the extension, call `api.sessions.invalidate(sessionId)` when that changes, or without an id for all conversations; not from inside `contribute`. It takes over what the user picked, and the user sees that this extension did it. Return nothing to change nothing. To forbid an action, use `toolCall.before`: taking a tool away does not stop another tool from doing the same.

```ts
let readOnly = false
api.stages.transform('contribute', () => (readOnly ? { tools: { remove: ['edit', 'write'] }, turn: [{ key: 'mode', text: 'Read-only mode: look, do not change files.' }] } : undefined))
api.commands.register({ name: 'read-only', run: ({ args: [state] }) => {
  readOnly = state === 'on'
  api.sessions.invalidate()
  return { stdout: `read-only is ${readOnly ? 'on' : 'off'}\n`, stderr: '', exitCode: 0 }
} })
```

A handler has 2 seconds (`contribute` 1, `toolCall.before` 30, `settle` 5). For longer work, start it without waiting for it. When `toolCall.before` fails, the tool is blocked. An extension that keeps failing is stopped until its files change.

Long text comes as `{ ref }` instead of a string: `await api.sessions.textOf(sessionId, value)` gives the string for both.

## api

- `api.process.run(command, args, { cwd, env, timeoutMs })` gives `{ exitCode, stdout, stderr }`.
- `api.sessions`: `get(id)`, `list()`, `messagesOnBranch(id)`, `create({ workdir })` gives `{ id }`, `send(id, text)`, `rename(id, title)`, `stop(id)` ends the turn that is running, `invalidate(id)` asks `contribute` again, `notify(id, { text })` shows a notice in the conversation.
- `api.models` and `api.providers`: see Models below.
- `api.models.complete({ sessionId, purpose, system, messages: [{ id: '1', role: 'user', content: [{ kind: 'text', text }] }] })` gives `{ text }`, using the model of that conversation. It costs the user money.
- `api.commands.register({ name, run: async ({ args, stdin }, ctx) => ({ stdout, stderr, exitCode }) })` adds a command to bash. `await ctx.ask({ kind, title })` asks the user and gives true or false.
- `api.storage.readJson('truth', name)` and `writeJson('truth', name, value)` keep data; `readJson` gives null when nothing was written yet. Declare `storage: { kinds: ['truth'] }` in the manifest. Not in the folder: a change there restarts the extension.
- `api.settings` and `api.secrets`: see Settings and keys below.
- `api.log.info(message, fields)` and `console.log` go to `extension log <id>`.
- `api.onDispose(fn)` runs when it stops. Timers and child processes stop by themselves.

## Settings and keys

What the user may want to change goes in `settings`, and keys go in `secrets`. The user fills in both in Settings, Extensions, My extensions.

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
      const key = await api.secrets.get('RAIN_KEY')
      if (!isFirstInSession || !remind) return
      return { promptEphemeral: [{ key: 'rain', text: key === null ? 'The weather key is missing.' : `City: ${city}` }] }
    })
  },
})
```

- Every setting needs `.default(...)`. Few settings, only what the user would really change. Titles in the language of the user.
- `api.secrets.get(name)` gives null until the user has filled it in. Filling it in reloads the extension. Never print a key.
- `api.settings.onChange(settings => ...)` runs when the user changes one; `api.settings.get()` always gives the latest.

## Both in one folder

Put a `SKILL.md` next to `extension.ts` when the user also asks for things by name. The extension registers the command and keeps the data, `SKILL.md` tells when to use the command. This one keeps terms the user explains, and explains them by itself in every message that has one:

`{{dir}}/terms/extension.ts`

```ts
import { defineExtension } from '@onething/extension-sdk'

export default defineExtension({
  manifest: { id: 'terms', name: 'Terms', version: '1.0.0', description: 'Keeps terms and explains them when a message has one', storage: { kinds: ['truth'] } },
  async activate(api) {
    const terms = (await api.storage.readJson<Record<string, string>>('truth', 'terms.json')) ?? {}
    const say = (value: unknown) => ({ stdout: `${JSON.stringify(value)}\n`, stderr: '', exitCode: 0 })
    api.commands.register({ name: 'terms', run: async ({ args: [action, term, meaning] }) => {
      if (action === 'list') return say(terms)
      if (action !== 'add' || !term || !meaning) return { stdout: '', stderr: 'terms add <term> <meaning> | terms list\n', exitCode: 1 }
      terms[term] = meaning
      await api.storage.writeJson('truth', 'terms.json', terms)
      return say({ [term]: meaning })
    } })
    api.stages.transform('turnSetup', async ({ userMessage }, { sessionId }) => {
      const message = await api.sessions.textOf(sessionId, userMessage.content)
      const known = Object.entries(terms).filter(([term]) => message.includes(term))
      if (known.length > 0) return { promptEphemeral: [{ key: 'terms', text: known.map(([term, meaning]) => `${term}: ${meaning}`).join('\n') }] }
    })
  },
})
```

`{{dir}}/terms/SKILL.md`

```md
---
name: terms
description: Keep what a term means. Use when the user explains a term to remember, or asks which terms are kept.
---
- `terms add "SLA" "Answer within 4 hours"`
- `terms list`
```

- `name` in `SKILL.md` is the folder name. No `onething-command` in it: that is for a program without an extension.
- The registered command works in bash of every conversation while the extension is enabled, right after `extension enable`.
- Reading the data once in `activate` and changing it there keeps two commands at the same time from losing one another's change.
- What you add while checking is kept. Give the command a way to remove it, or remove it before you finish.

## Models

`api.models.list()` gives every model that can be used now: `{ providerId, providerName, modelId, contextWindow, maxOutputTokens, thinking, images, documents, tools }`.

`api.models.stream(input)` answers piece by piece, `complete` at once. Both take the same input: `{ purpose, messages, system, tools, params, signal }` with `providerId` and `modelId`, or with `sessionId` for the model of that conversation. `purpose` is one word saying what it is for. `complete` gives `{ text, toolCalls, finish, usage }`.

```ts
const events = api.models.stream({ providerId, modelId, purpose: 'demo', messages, tools: [{ name: 'add', description: 'Adds', inputSchema: { type: 'object', properties: { a: { type: 'number' } } } }] })
for await (const event of events) {
  if (event.type === 'text' || event.type === 'thinking') write(event.text)
  if (event.type === 'toolCall') write(`${event.id} ${event.name} ${JSON.stringify(event.args)}`)
  if (event.type === 'end') write(`${event.finish} ${event.usage.outputTokens}`)
}
```

- Tools are not run for you: run the call yourself, then ask again with the call and its result added to `messages`.
- A message is `{ id, role, content }`, role `user` or `assistant`. Content parts: `{ kind: 'text', text }`, `{ kind: 'image', mime, name, data }` with base64 data, `{ kind: 'tool_use', id, name, input }` and `{ kind: 'tool_result', toolUseId, content, isError }`. A call and its result both go in an `assistant` message.
- `finish` is `stop`, `tool_calls`, `length` or `error`. `params`: `{ maxTokens, temperature, thinking }`.
- Leaving the loop or aborting `signal` stops the request. A failure throws, with `status` when the provider gave one.
- It costs the user money, also without a `sessionId`. Say so.

To let other programs use onething, open a server with `node:http` in `activate`, close it in `api.onDispose`, listen on 127.0.0.1 only, and refuse requests without a key that the extension makes itself. For a whole conversation instead of only a model, use `api.sessions.create` and `send`; the answer comes piece by piece in `api.stages.observe('part.chunk', ({ kind, text }, { sessionId }) => ...)`, kind `text` or `reasoning`, and is over at `settle`. When the other program goes away, end it with `api.sessions.stop(id)`. What needs permission still asks the user in onething.

## Model providers

`api.providers.register(provider)` adds a provider to the model menu. The user puts the key in Settings, Models; it is never in the files. When the provider speaks a known format, describe it:

```ts
api.providers.register({
  id: 'acme', name: 'Acme', baseUrl: 'https://api.acme.example/v1', format: 'openai-chat',
  models: [{ id: 'acme-1', contextWindow: 200000, maxOutputTokens: 32000, price: { input: 1, output: 4 }, images: true }],
})
```

- `format`: `openai-chat` (what most providers call OpenAI compatible), `openai-responses`, `anthropic-messages` or `gemini-generate-content`. `baseUrl` is what comes before `/chat/completions`, `/responses`, `/v1/messages` or `/v1beta/models`.
- `models` can be left out when the provider lists its own. Only `id` is needed. `price` is in US dollars per million tokens. `thinking: { levels: ['off', 'low', 'high'], default: 'off' }` when it can think. Take the numbers from the provider's documentation, do not guess them.
- `needsKey: false` when it needs none, such as a server on this machine. `headers` adds headers, for the two `openai-` formats.

Otherwise leave out `baseUrl` and `format`, list the `models`, and answer yourself:

```ts
api.providers.register({
  id: 'odd', name: 'Odd', models: [{ id: 'odd-1' }],
  async *stream({ modelId, system, messages, tools, params, apiKey, signal }) {
    const response = await fetch(`${vendor}/ask`, { method: 'POST', signal, headers: { 'x-key': apiKey }, body: JSON.stringify({ modelId, system, messages, tools, params }) })
    if (!response.ok) throw Object.assign(new Error(await response.text()), { status: response.status })
    const decoder = new TextDecoder()
    for await (const bytes of response.body!) yield { type: 'text', text: decoder.decode(bytes, { stream: true }) }
    yield { type: 'end', finish: 'stop', usage: { inputTokens: 10, outputTokens: 5 } }
  },
})
```

It yields the events of `api.models.stream`: `text`, `thinking`, `toolCall` with `args` as an object, and `end` with the real token counts. Throw with `status` so a bad key or an empty balance is recognised.

There is nothing else yet: no model tools, no web pages inside onething. Say so when the user asks for one of these.

## Steps

1. Write the files.
2. `extension enable <id>`. The user sees a card and has to allow it, so say what the extension will do before running it. If they refuse, stop.
3. Make the moment happen and check that it worked, such as running a command that should be blocked. Commands run for real while you check, and a mistake lets through what should be blocked, so check in a temporary folder or repository made for it, not on the user's files, repositories or accounts. What only happens after this turn cannot be seen now: say so, and check it in the next turn with `extension log <id>`.
4. Tell the user what now happens by itself, and that they can turn it off in Settings, Extensions, My extensions. If it needs a key, ask them to fill it in there and stop until they say it is done.

To change one, edit its files. The result of that call says whether the new version is running or what is wrong with it. No enabling again.

Never write a key of the user into a file or ask for one in the conversation. An extension sees the environment variables of onething.
