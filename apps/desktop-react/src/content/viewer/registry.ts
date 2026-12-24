import type { ComponentType } from 'react'
import type { MessageKey } from '../../i18n'
import type { ViewerFile, ViewerView } from '../../data/viewer-source'



export interface ViewerTyping {
  readonly text: string | null
  readonly base: string | null
  readonly takeFocus: boolean
  readonly onText: (text: string) => void
  readonly onShowChange?: (line: number) => void
}

export interface ViewerBodyProps {
  file: ViewerFile
  view: ViewerView
  typing?: ViewerTyping
  onView(patch: Partial<ViewerView>): void
  onReveal?: () => void
}

export interface ViewerViewMode {
  id: string
  labelKey: MessageKey
  on(view: ViewerView): boolean
  patch: Partial<ViewerView>
}

export interface ViewerStatusItem {
  id: string
  labelKey: MessageKey
  on?: boolean
  onToggle(): void
}

export interface ViewerHandler {
  id: string
  match(file: ViewerFile): boolean
  Body: ComponentType<ViewerBodyProps>
  viewModes?: readonly ViewerViewMode[]
  viewModesLabelKey?: MessageKey
  status?(props: ViewerBodyProps): string | undefined
  statusItems?(props: ViewerBodyProps): ViewerStatusItem[]
  lineCount?(props: ViewerBodyProps): number | undefined
}

class ViewerHandlerRegistry {
  private readonly handlers: ViewerHandler[] = []
  private fallbackId: string | undefined

  register(handler: ViewerHandler, options?: { fallback?: boolean }): void {
    if (this.handlers.some((h) => h.id === handler.id)) {
      throw new Error(`查看器型重复注册:${handler.id}(同一个 id 只能有一个处理器)`)
    }
    this.handlers.push(handler)
    if (options?.fallback) this.fallbackId = handler.id
  }

  resolve(file: ViewerFile): ViewerHandler {
    const hit = this.handlers.find((h) => h.match(file))
    if (hit) return hit
    const fallback = this.handlers.find((h) => h.id === this.fallbackId)
    if (!fallback) {
      throw new Error('查看器注册表还没装:兜底处理器缺席(是不是漏了 import ./kinds)')
    }
    return fallback
  }

  ids(): string[] {
    return this.handlers.map((h) => h.id)
  }

  matchOnly(file: ViewerFile): ViewerHandler | undefined {
    return this.handlers.find((h) => h.match(file))
  }

  unregister(id: string): void {
    const at = this.handlers.findIndex((h) => h.id === id)
    if (at >= 0) this.handlers.splice(at, 1)
    if (this.fallbackId === id) this.fallbackId = undefined
  }
}

const viewers = new ViewerHandlerRegistry()

export function registerViewer(handler: ViewerHandler, options?: { fallback?: boolean }): void {
  viewers.register(handler, options)
}

export function resolveViewer(file: ViewerFile): ViewerHandler {
  return viewers.resolve(file)
}

export function resolveViewerByKind(kind: ViewerFile['kind']): ViewerHandler | undefined {
  const probe = { kind } as ViewerFile
  return viewers.ids().length > 0 ? viewers.matchOnly(probe) : undefined
}

export function registeredViewerIds(): string[] {
  return viewers.ids()
}

export function disposeRegistrations(options: {
  viewers?: readonly string[]
  navigators?: readonly string[]
  keymaps?: readonly string[]
}): void {
  for (const id of options.viewers ?? []) viewers.unregister(id)
  for (const id of options.navigators ?? []) {
    const at = navigators.findIndex((n) => n.id === id)
    if (at >= 0) navigators.splice(at, 1)
  }
  for (const id of options.keymaps ?? []) {
    const at = keymaps.findIndex((k) => k.id === id)
    if (at >= 0) keymaps.splice(at, 1)
  }
}


export interface ViewerJumpCandidate {
  id: string
  label: string
  line: number
  hint?: string
}

export interface ViewerNavigatorContext {
  file: ViewerFile
  lineCount: number
}

export interface ViewerNavigator {
  id: string
  sigil: string
  labelKey: MessageKey
  list?(query: string, ctx: ViewerNavigatorContext): ViewerJumpCandidate[]
  cycle?: boolean
}

const navigators: ViewerNavigator[] = []

export function registerNavigator(navigator: ViewerNavigator): void {
  if (navigators.some((n) => n.id === navigator.id)) {
    throw new Error(`跳转提供者重复注册:${navigator.id}`)
  }
  if (navigators.some((n) => n.sigil === navigator.sigil)) {
    throw new Error(`跳转前缀被占了:「${navigator.sigil}」(一个符号只能有一个提供者)`)
  }
  navigators.push(navigator)
}

export function listNavigators(): readonly ViewerNavigator[] {
  return navigators
}

export function navigatorFor(query: string): ViewerNavigator | undefined {
  const withSigil = navigators
    .filter((n) => n.sigil && query.startsWith(n.sigil))
    .sort((a, b) => b.sigil.length - a.sigil.length)[0]
  return withSigil ?? navigators.find((n) => n.sigil === '')
}


export interface ViewerKeymap {
  id: string
  nameKey: MessageKey
  modes?: readonly string[]
  commandLine?: boolean
  implemented?: boolean
}

const keymaps: ViewerKeymap[] = []

export function registerKeymap(keymap: ViewerKeymap): void {
  if (keymaps.some((k) => k.id === keymap.id)) {
    throw new Error(`键位档重复注册:${keymap.id}`)
  }
  keymaps.push(keymap)
}

export function listKeymaps(): readonly ViewerKeymap[] {
  return keymaps
}

export function keymapById(id: string): ViewerKeymap | undefined {
  return keymaps.find((k) => k.id === id)
}
