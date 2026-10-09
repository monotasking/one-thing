import { quietFocus, withProgrammaticFocus } from './quiet'

/** Programmatic focus may also need to cross a native view boundary. DOM focus
 * events alone cannot distinguish that request from window focus restoration. */
const nativeTargets = new WeakMap<HTMLElement, () => void>()
const hosts = new WeakMap<Document, () => void>()

export function registerFocusHost(document: Document, focus: () => void): () => void {
  hosts.set(document, focus)
  return () => { if (hosts.get(document) === focus) hosts.delete(document) }
}

export function registerFocusTarget(element: HTMLElement, focus: () => void): () => void {
  nativeTargets.set(element, focus)
  return () => { if (nativeTargets.get(element) === focus) nativeTargets.delete(element) }
}

export function focusElement(element: HTMLElement | null | undefined): void {
  if (!element?.isConnected) return
  const native = nativeTargets.get(element)
  if (native) native()
  else {
    // 树送的焦点:里面发的 focusin 不算「人走进来」,落到文本载体上还要标 quiet(判词在 quiet.ts)。
    withProgrammaticFocus(() => element.focus({ preventScroll: true }))
    quietFocus(element)
    if (!element.ownerDocument.hasFocus()) hosts.get(element.ownerDocument)?.()
  }
}
