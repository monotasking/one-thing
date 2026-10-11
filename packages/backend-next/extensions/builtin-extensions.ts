import type { ExtensionDefinition } from '@onething/backend-next/extension'
import { deepseekExtension } from './deepseek/deepseek-extension.js'
import { fakeProviderExtension } from './fake-provider/fake-provider-extension.js'

export const BUILTIN_EXTENSIONS: readonly ExtensionDefinition[] = [
  fakeProviderExtension,
  deepseekExtension,
]
