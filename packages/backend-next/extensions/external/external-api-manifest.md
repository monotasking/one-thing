# manifest

The manifest, settings the user can change, keys.

- `defineExtension({ manifest, activate })` from `@onething/extension-sdk` is the default export of `extension.ts`. `z` comes from the same package.
- `family`, `settings.scope` and `settings.migrate` do nothing for an extension in a folder. Leave them out. `settings.scope: 'space'` is refused.
- `stages` only sets the order between extensions. It is not needed to use a moment.
- Every setting needs `.default(...)` or `.optional()`. `.meta({ title, description })` gives the words the user sees.
- `provides` is for an extension that adds a provider and only has to run while it is used. See `extension api providers`.
- `replaces` turns a whole built-in extension off and does its work here instead. The user is asked first, and it comes back when this extension is turned off. Until the user agrees nothing in `extension.ts` runs. It cannot be used together with `provides`.
- Can be replaced: `auto-title` (names new conversations), `project-instructions` (reads `AGENTS.md` of the project), `tool-review` (lets a model check commands before they run). What the interface of onething depends on cannot, enabling says why. To compact the history another way use `api.stages.answer('compact', …)`, not `replaces`.
- When two extensions replace the same one, the one enabled last wins and the other one stops.
- `api.settings` throws when the manifest has no `settings`. `api.secrets.get` throws for a name that is not in `secrets`.

`ProvidedProviderGiven`: see `extension api providers`.

```ts
interface ExtensionDefinition {
  manifest: ExtensionManifest
  activate(api: ExtensionApi): void | Promise<void> // Runs when the extension starts. Register everything here. Throwing here means it does not start.
}

interface ExtensionApi {
  id: string // The `id` of the manifest.
  settings: ExtensionSettings
  secrets: {
    get(name: string): Promise<string | null> // null until the user has filled it in. Filling it in restarts the extension. Never print it.
  }
}

interface ExtensionManifest {
  id: string // Same as the folder. Lowercase letters, digits and hyphens, starting with a letter.
  name: string // What the user sees.
  family?: string // No effect here.
  version: string
  description: string // One sentence for the user: what it does.
  dependencies?: string[] // Ids of extensions that must be running first. Without them this one does not start.
  // Order between extensions, per moment.
  stages?: {
    settings?: StageOrder // Not available here.
    memory?: StageOrder // Not available here.
    contribute?: StageOrder
    turnSetup?: StageOrder
    compact?: StageOrder
    view?: StageOrder
    'request.before'?: StageOrder
    'request.after'?: StageOrder
    'part.chunk'?: StageOrder
    'part.end'?: StageOrder
    'toolCall.before'?: StageOrder
    'toolCall.after'?: StageOrder
    settle?: StageOrder
  }
  requires?: string[] // Leave out. For features only some builds of onething have.
  storage?: ExtensionStorageSpec // Needed for `api.storage`.
  settings?: ExtensionSettingsSpec // What the user can change, shown in Settings.
  secrets?: ExtensionSecretSpec[] // Keys the user fills in, shown in Settings.
  // What is there also while the extension is stopped.
  provides?: {
    provider: ProvidedProviderGiven // A provider for the model menu, answered with `api.provider.answer`.
  }
  replaces?: string[] // Ids of built-in extensions that stop while this one is enabled.
}

interface ExtensionSettings {
  get<T extends Record<string, unknown>>(): T // The latest values, defaults filled in.
  patch(patch: Record<string, unknown>): Promise<void> // Changes only the given keys. Refused when it does not fit the schema.
  onChange(listener: (value: Record<string, unknown>, keys: string[]) => void): () => void // `keys` are the ones that changed. The function it returns stops it.
}

interface StageOrder {
  before?: string[] // Ids of extensions that run after this one.
  after?: string[] // Ids of extensions that run before this one.
}

interface ExtensionStorageSpec {
  kinds: ExtensionStorageKind[] // Every kind used with `api.storage`.
}

interface ExtensionSettingsSpec {
  version: number // Write 1.
  scope?: SettingsScope // Leave out. `space` is refused.
  schema: z.ZodType // `z.object({ ... })`, each field with `.default(...)`.
  migrate?: (value: Record<string, unknown>, fromVersion: number) => Record<string, unknown> // No effect here.
}

interface ExtensionSecretSpec {
  name: string // Letters, digits and `_`, not starting with a digit.
  title?: string // What the user sees.
  description?: string // Where to get it.
}

// truth: cannot be made again. derived: can be made again. placed: own folder directly in the data folder, for files the user looks for.
type ExtensionStorageKind = 'truth' | 'derived' | 'placed'

type SettingsScope = 'global' | 'space'
```

## Example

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
