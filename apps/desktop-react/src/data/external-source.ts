import { chooseBackend } from './backends'
import { NextExternalBackend } from './next/external-next'

const builtNext: { current?: NextExternalBackend } = {}

const nextExternal = (): NextExternalBackend => {
  builtNext.current = new NextExternalBackend()
  return builtNext.current
}

export function externalBackend(): NextExternalBackend | undefined {
  return chooseBackend({ next: nextExternal })
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    builtNext.current?.close()
    builtNext.current = undefined
  })
}
