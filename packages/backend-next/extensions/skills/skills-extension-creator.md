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
- Importable: `@onething/extension-sdk`, `zod`, everything in Node. Install other packages with `npm install` in the folder.

## Everything else: `extension api`

This page is only the start. `extension api <page>` in bash prints every function and field of a part, what it does and its limits, most with an example. Read the page before you use something that is not shown here. The pages are complete and belong to the onething that is running, so do not look for its source code. What is in no page does not exist: say so to the user.

| Page | Read it for |
| --- | --- |
| `moments` | any moment: its data, what can be returned, how long it has. Also `view` and `part.end` |
| `messages` | what a message and a tool result hold, for `view`, `compact`, `models` and `providers` |
| `manifest` | settings the user can change, keys |
| `basics` | bash commands, stored data, running programs, the log |
| `sessions` | creating, reading, messaging or stopping conversations |
| `conversation` | what is inside a conversation that was read |
| `models` | asking a model, or lending the models to other programs |
| `providers` | adding a model provider |
| `tools` | the tools of this conversation and their arguments, for `toolCall.before` and `toolCall.after` |

## Moments

`api.stages.transform(moment, handler)` returns only the fields to change, or nothing. `api.stages.observe(moment, handler)` just looks. `api.stages.answer('compact', handler)` compacts the history instead of onething. Options go before the handler: `{ when: { provider: 'my-api' } }` limits it to conversations that use a model of that provider. A handler gets the data of the moment, then `{ sessionId, spaceId, runId, signal }`.

| Moment | When |
| --- | --- |
| `contribute` | for a whole conversation: its tools, model and instructions |
| `turnSetup` | a message starts a turn |
| `compact` | the history is getting too long, or the user asked to compact it. Only `answer` |
| `view` | before the model reads the history |
| `request.before` | right before each request to a model |
| `request.after` | a model has answered |
| `part.chunk` | a piece of the answer has arrived |
| `part.end` | a part of the answer is finished, before it is saved |
| `toolCall.before` | a tool is about to run |
| `toolCall.after` | a tool has finished |
| `settle` | the turn is over |

The answer to `contribute` is kept until something it was given changes. When it depends on anything else, call `api.sessions.invalidate()` when that changes:

```ts
import { defineExtension } from '@onething/extension-sdk'

export default defineExtension({
  manifest: { id: 'read-only', name: 'Read only', version: '1.0.0', description: 'Turns the editing tools off and on' },
  activate(api) {
    let readOnly = false
    api.stages.transform('contribute', () => (readOnly ? { tools: { remove: ['edit', 'write'] }, turn: [{ key: 'mode', text: 'Read-only mode: look, do not change files.' }] } : undefined))
    api.commands.register({ name: 'read-only', run: ({ args: [state] }) => {
      readOnly = state === 'on'
      api.sessions.invalidate()
      return { stdout: `read-only is ${readOnly ? 'on' : 'off'}\n`, stderr: '', exitCode: 0 }
    } })
  },
})
```

- Taking a tool away does not forbid an action, another tool can do the same. Block it in `toolCall.before`.
- Every moment except `view` has a time limit, from 0.05 to 30 seconds. For longer work, start it without waiting for it.
- Long text comes as `{ ref }` instead of a string. `await api.sessions.textOf(sessionId, value)` gives the string for both.

## Both in one folder

Put a `SKILL.md` next to `extension.ts` when the user also asks for things by name. The extension registers the command and keeps the data, `SKILL.md` tells when to use the command. This one keeps terms the user explains, and explains them by itself in every message that has one:

`{{dir}}/terms/extension.ts`

```ts
import { defineExtension } from '@onething/extension-sdk'

export default defineExtension({
  manifest: { id: 'terms', name: 'Terms', version: '1.0.0', description: 'Keeps terms and explains them when a message has one', storage: { kinds: ['truth'] } },
  async activate(api) {
    const terms = (await api.storage.readJson<Record<string, string>>('truth', 'terms.json')) ?? {}
    let saved = Promise.resolve()
    const say = (value: unknown) => ({ stdout: `${JSON.stringify(value)}\n`, stderr: '', exitCode: 0 })
    api.commands.register({ name: 'terms', run: async ({ args: [action, term, meaning] }) => {
      if (action === 'list') return say(terms)
      if (action !== 'add' || !term || !meaning) return { stdout: '', stderr: 'terms add <term> <meaning> | terms list\n', exitCode: 1 }
      terms[term] = meaning
      saved = saved.catch(() => undefined).then(() => api.storage.writeJson('truth', 'terms.json', terms))
      await saved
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
- Two commands can run at the same time. Read the data once in `activate`, change it there, and save one after another as `saved` does, or a change is lost.
- What you add while checking is kept. Give the command a way to remove it, or remove it before you finish.

## What to watch for

- Asking a model and `api.sessions.send` cost the user money. Say so.
- A server listens on 127.0.0.1 only and refuses requests without a key that the extension makes itself.
- Few settings, only what the user would really change. Titles in the language of the user.
- Take prices and limits of a model from the documentation of the provider, do not guess them.
- Extensions cannot add model tools or web pages inside onething.

## Steps

1. Read the pages of `extension api` for what you need, then write the files.
2. `extension enable <id>`. The user sees a card and has to allow it, so say what the extension will do before running it. If they refuse, stop. An extension that compacts the history of every conversation shows a second card.
3. Make the moment happen and check that it worked, such as running a command that should be blocked. Commands run for real while you check, and a mistake lets through what should be blocked, so check in a temporary folder or repository made for it, not on the user's files, repositories or accounts. What only happens after this turn cannot be seen now: say so, and check it in the next turn with `extension log <id>`.
4. Tell the user what now happens by itself, and that they can turn it off in Settings, Extensions, My extensions. If it needs a key, ask them to fill it in there and stop until they say it is done.

To change one, edit its files. The result of that call says whether the new version is running or what is wrong with it. No enabling again.

Never write a key of the user into a file or ask for one in the conversation. An extension sees the environment variables of onething.
