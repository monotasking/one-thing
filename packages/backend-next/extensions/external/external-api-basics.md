# basics

Bash commands, stored data, running programs, log, other extensions.

- Handlers, timers and child processes end when the extension stops. A server or file that was opened is closed in `api.onDispose`.
- `api.storage` needs `storage: { kinds: ['truth'] }` in the manifest, with every kind that is used. Do not write into the folder of the extension: a change there restarts it.
- Names in `api.storage` are made of letters, digits, `.`, `_` and `-`, each part starting with a letter or digit. `/` makes folders.
- Two writes to one file at the same time can land in the wrong order. Read once in `activate`, keep the value in memory, and start a write when the one before has finished.

```ts
interface ExtensionApi {
  log: ExtensionLog
  commands: {
    register(command: Command): () => void // Adds a command to bash in every conversation. The function it returns takes it away.
  }
  storage: ExtensionStorage
  process: {
    // Runs a program without a shell and waits. No stdin. A failure is in the result, it does not throw.
    run(command: string, args: string[], options?: {
      cwd?: string // Default: the folder onething runs in. Give one.
      env?: Record<string, string> // Added to the environment of onething.
      timeoutMs?: number // Default 30000. Then it is killed.
    }): Promise<ProcessOutcomeOnWire>
  }
  extensions: ExtensionCalls
  onDispose(dispose: () => void | Promise<void>): void // Runs when the extension stops or restarts.
}

// All go to `extension log <id>`, `console.log` too.
interface ExtensionLog {
  debug(message: string, fields?: Record<string, unknown>): void
  info(message: string, fields?: Record<string, unknown>): void
  warn(message: string, fields?: Record<string, unknown>): void
  error(message: string, fields?: Record<string, unknown>): void
}

interface Command {
  name: string // Lowercase letters, digits and `-`. Not one that is taken.
  run(request: CommandRequest, ctx: CommandContext): CommandAnswerOnWire | Promise<CommandAnswerOnWire> // Runs without a permission question. Use `ctx.ask` for what the user should decide.
}

interface ExtensionStorage {
  ensureDir(kind: ExtensionStorageKind, name?: string): Promise<string> // Makes the folder and gives its absolute path, for files you write yourself.
  readJson<T>(kind: ExtensionStorageKind, name: string): Promise<T | null> // null when it was never written.
  writeJson(kind: ExtensionStorageKind, name: string, value: unknown): Promise<void>
  writeText(kind: ExtensionStorageKind, name: string, text: string): Promise<string> // Gives the absolute path of the file.
  remove(kind: ExtensionStorageKind, name: string): Promise<void> // A file or a whole folder. Fine when it is not there.
  list(kind: ExtensionStorageKind): Promise<string[]> // Names in the top folder, sorted.
}

interface ProcessOutcomeOnWire {
  exitCode: number | null // null when it was killed or did not start.
  signal: string | null // Set when it was killed.
  stdout: string // At most 64 MB, then it is killed.
  stderr: string // The first 64 KB.
  startError: string | null // Set when it could not start, such as no such program.
  timedOut: boolean
}

interface ExtensionCalls {
  has(id: string): Promise<boolean> // Whether that extension is running.
  call<T>(id: string, method: string, input: Record<string, unknown>, options?: { signal?: AbortSignal }): Promise<T> // Calls a function another extension offers. Extensions in folders cannot offer any yet.
}

interface CommandRequest {
  name: string
  args: string[] // What came after the name, already split.
  stdin: string // What was piped in, `''` when nothing.
}

interface CommandContext {
  signal: AbortSignal // Aborted when the user stops the turn.
  // Shows the user a question and waits. false when refused. When the user allows everything (`yolo`), true without asking.
  ask(question: {
    kind: string // One word for what it is about.
    title: string // What the user reads.
  }): Promise<boolean>
  sessionId: string
  spaceId: string
  runId: string // The turn it was called in.
  callId: string // The `id` of the bash call it was called in.
  workdir: string | null // The folder of the conversation, not where bash is after `cd`. null when it has none.
}

interface CommandAnswerOnWire {
  stdout: string // End it with a newline.
  stderr: string
  exitCode: number // 0 when it worked.
}

// truth: cannot be made again. derived: can be made again. placed: own folder directly in the data folder, for files the user looks for.
type ExtensionStorageKind = 'truth' | 'derived' | 'placed'
```

## Example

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
