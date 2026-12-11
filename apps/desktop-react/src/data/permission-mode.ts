import { chooseBackend } from './backends'
import type { Mutation } from './kernel'
import { NextPermissionMode } from './next/permission-mode-next'


export interface PermissionMode {
  readonly direct: boolean
  readonly followsProject: boolean
}

export interface PermissionModeWrite {
  readonly sessionId: string
  readonly direct: boolean
}

export interface PermissionModeSlot {
  readonly useMode: (sessionId: string) => PermissionMode | undefined
  readonly set: Mutation<PermissionModeWrite, void>
}

export interface PermissionModeBackend {
  readonly mode?: PermissionModeSlot
}

const NO_SWITCH: PermissionModeBackend = {}

const builtNext: { current?: NextPermissionMode } = {}

const legacyMode = (): PermissionModeBackend => NO_SWITCH
const nextMode = (): PermissionModeBackend => {
  builtNext.current = new NextPermissionMode()
  return builtNext.current
}

export function permissionModeBackend(): PermissionModeBackend {
  return chooseBackend({ legacy: legacyMode, next: nextMode })
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    builtNext.current?.close()
    builtNext.current = undefined
  })
}
