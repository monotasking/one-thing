import { chooseBackend } from './backends'
import type { ExtensionsBackend } from './extensions-backend'
import { NextExtensionsBackend } from './next/extensions-next'


const builtNext: { current?: NextExtensionsBackend } = {}

const nextExtensions = (): ExtensionsBackend => {
  builtNext.current = new NextExtensionsBackend()
  return builtNext.current
}

export function extensionsBackend(): ExtensionsBackend | undefined {
  return chooseBackend({ next: nextExtensions })
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    builtNext.current?.close()
    builtNext.current = undefined
  })
}
