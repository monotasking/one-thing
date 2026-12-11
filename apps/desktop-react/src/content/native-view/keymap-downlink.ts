import { focusScopeAnswersOf, focusScopeClaimsOf } from '../../focus/scopes'
import { dispatchHostCommand } from '../../focus/dispatch'
import { focusTree } from '../../focus/registry'
import { routeCommand } from '../../focus/transitions'
import { chordOfCombo } from '../../keymap/chord'
import { projectAppMenu } from '../../keymap/menu-projection'
import { currentKeymapPlatform, useKeymapStore } from '../../keymap/store'
import { KEYMAP_COMMANDS, effectiveCombos } from '../../keymap/transitions'
import { useStageStore } from '../../stage/store'
import { getLogger } from '../../services/log'
import { nativeViewBridge } from '../../data/browser-port'
import type { AppMenuSpec, NativeViewPush } from '../../data/browser-port'
import type { CommandId, KeymapPlatform, KeymapState } from '../../keymap/types'
import type { FocusScopeId } from '../../focus/types'

export { chordOfCombo } from '../../keymap/chord'


export function boundChordsFor(
  scopes: readonly FocusScopeId[],
  state: KeymapState,
  platform: KeymapPlatform,
): string[] {
  const answered = new Set<string>()
  for (const scope of scopes) {
    for (const answer of focusScopeAnswersOf(scope)) answered.add(answer.command)
  }
  const out = new Set<string>()
  for (const command of KEYMAP_COMMANDS) {
    if (command.nativeView !== 'reserve') continue
    if (!command.app && !answered.has(command.id)) continue
    for (const combo of effectiveCombos(state, command.id)) {
      out.add(chordOfCombo(combo, platform))
    }
  }
  for (const scope of scopes) {
    for (const claim of focusScopeClaimsOf(scope)) out.delete(chordOfCombo(claim, platform))
  }
  return [...out].sort()
}

export const NATIVE_VIEW_HOST_SCOPES: readonly FocusScopeId[] = ['leaf']

const SCOPES = new Map<FocusScopeId, number>()
let appLinks = 0
let unsubscribers: (() => void)[] = []
let lastSent: string | undefined
let lastLocale: string | undefined
let lastMenu: AppMenuSpec | undefined
let lastChords: readonly string[] | undefined

const log = getLogger('shell.menu')

export type KeymapPushTrigger = 'start' | 'release' | 'keymap' | 'focus' | 'locale'

export function menuFrameChangedKeys(
  prev: { menu: AppMenuSpec; chords: readonly string[] } | undefined,
  next: { menu: AppMenuSpec; chords: readonly string[] },
): string[] {
  if (!prev) return ['*']
  const out: string[] = []
  if (prev.chords.join('\u0000') !== next.chords.join('\u0000')) out.push('chords')
  const before = new Map<string, AppMenuSpec['sections'][number]['items'][number]>()
  for (const section of prev.menu.sections) for (const item of section.items) before.set(item.id, item)
  const seen = new Set<string>()
  for (const section of next.menu.sections) {
    for (const item of section.items) {
      seen.add(item.id)
      const was = before.get(item.id)
      if (!was || was.label !== item.label || was.chord !== item.chord || was.enabled !== item.enabled) {
        out.push(item.id)
      }
    }
  }
  for (const id of before.keys()) if (!seen.has(id)) out.push(id)
  const sectionsBefore = prev.menu.sections.map((section) => section.label).join('\u0000')
  const sectionsAfter = next.menu.sections.map((section) => section.label).join('\u0000')
  if (sectionsBefore !== sectionsAfter) out.push('sections')
  return out
}

function commandEnabled(id: CommandId): boolean {
  return routeCommand(focusTree.nodes(), focusTree.activePath(), id) !== null
}

function currentMenu(platform: KeymapPlatform): AppMenuSpec {
  return projectAppMenu({
    state: useKeymapStore.getState(),
    platform,
    isEnabled: commandEnabled,
  })
}

function push(trigger: KeymapPushTrigger): void {
  const bridge = nativeViewBridge()
  if (!bridge) return
  const platform = currentKeymapPlatform()
  const chords = boundChordsFor(
    [...SCOPES.keys(), ...NATIVE_VIEW_HOST_SCOPES],
    useKeymapStore.getState(),
    platform,
  )
  const menu = currentMenu(platform)
  const signature = `${chords.join('\u0000')}\u0001${JSON.stringify(menu)}`
  if (signature === lastSent) return
  lastSent = signature
  log.debug('menu frame sent', {
    trigger,
    changedKeys: menuFrameChangedKeys(
      lastMenu && lastChords ? { menu: lastMenu, chords: lastChords } : undefined,
      { menu, chords },
    ),
  })
  lastMenu = menu
  lastChords = chords
  bridge.send({ verb: 'keymap', chords, menu })
}

function subscribe(): void {
  if (unsubscribers.length > 0) return
  lastLocale = useStageStore.getState().locale
  unsubscribers = [
    useKeymapStore.subscribe(() => push('keymap')),
    focusTree.subscribe(() => push('focus')),
    useStageStore.subscribe(() => {
      const locale = useStageStore.getState().locale
      if (locale === lastLocale) return
      lastLocale = locale
      push('locale')
    }),
    bridgeOn(message => {
      if (message.kind !== 'command') return
      dispatchHostCommand(message.id as CommandId)
    }),
  ]
}

function bridgeOn(handler: (message: NativeViewPush) => void): () => void {
  return nativeViewBridge()?.on(handler) ?? (() => {})
}

function unsubscribeAll(): void {
  for (const off of unsubscribers) off()
  unsubscribers = []
  lastSent = undefined
  lastLocale = undefined
  lastMenu = undefined
  lastChords = undefined
}

function linked(): boolean {
  return appLinks > 0 || SCOPES.size > 0
}

function release(): void {
  if (linked()) {
    push('release')
    return
  }
  unsubscribeAll()
}

export function startKeymapDownlink(): () => void {
  appLinks += 1
  subscribe()
  push('start')
  let released = false
  return () => {
    if (released) return
    released = true
    appLinks -= 1
    release()
  }
}

export function startNativeViewKeymapDownlink(scope: FocusScopeId): () => void {
  SCOPES.set(scope, (SCOPES.get(scope) ?? 0) + 1)
  subscribe()
  push('start')
  let released = false
  return () => {
    if (released) return
    released = true
    const left = (SCOPES.get(scope) ?? 1) - 1
    if (left > 0) SCOPES.set(scope, left)
    else SCOPES.delete(scope)
    release()
  }
}

export function resetNativeViewKeymapDownlink(): void {
  SCOPES.clear()
  appLinks = 0
  unsubscribeAll()
}
