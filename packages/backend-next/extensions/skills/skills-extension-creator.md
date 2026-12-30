---
name: extension-creator
description: Make onething do something by itself, or change how it works. Use when the user wants something to happen automatically, such as after every turn, before a tool runs or when a conversation starts, including only the first time each day, wants some actions blocked, or wants one of their onething extensions changed. Something that happens at a clock time is an automation instead.
---
An extension is a folder in `{{dir}}` holding an `extension.ts`. It keeps running in the background and is called at fixed moments of a conversation. For something the user asks for by name, make a tool instead (tool-creator).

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
| `toolCall.after` | a tool has finished | `toolId`, `args`, `result`, `ok` | `result`, `ok` |
| `request.after` | the model has answered | `modelId`, `usage`, `error` | |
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
- `api.sessions`: `get(id)`, `list()`, `messagesOnBranch(id)`, `create({ workdir })` gives `{ id }`, `send(id, text)`, `rename(id, title)`, `invalidate(id)` asks `contribute` again, `notify(id, { text })` shows a notice in the conversation.
- `api.models.complete({ sessionId, purpose, system, messages: [{ id: '1', role: 'user', content: [{ kind: 'text', text }] }] })` gives `{ text }`, using the model of that conversation. It costs the user money.
- `api.commands.register({ name, run: async ({ args, stdin }, ctx) => ({ stdout, stderr, exitCode }) })` adds a command to bash. `await ctx.ask({ kind, title })` asks the user and gives true or false.
- `api.storage.readJson('truth', name)` and `writeJson('truth', name, value)` keep data; `readJson` gives null when nothing was written yet. Declare `storage: { kinds: ['truth'] }` in the manifest. Not in the folder: a change there restarts the extension.
- `api.log.info(message, fields)` and `console.log` go to `extension log <id>`.
- `api.onDispose(fn)` runs when it stops. Timers and child processes stop by themselves.

There is nothing else yet: no settings page, no model tools, no web pages, no model providers. Say so when the user asks for one of these.

## Steps

1. Write the files.
2. `extension enable <id>`. The user sees a card and has to allow it, so say what the extension will do before running it. If they refuse, stop.
3. Make the moment happen and check that it worked, such as running a command that should be blocked. Commands run for real while you check, and a mistake lets through what should be blocked, so check in a temporary folder or repository made for it, not on the user's files, repositories or accounts. What only happens after this turn cannot be seen now: say so, and check it in the next turn with `extension log <id>`.
4. Tell the user what now happens by itself, and that `extension disable <id>` stops it.

To change one, edit its files. The result of that call says whether the new version is running or what is wrong with it. No enabling again.

Never write a key into a file or ask for one in the conversation. An extension sees the environment variables of onething.
