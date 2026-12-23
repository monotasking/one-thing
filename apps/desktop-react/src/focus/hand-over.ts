export function holdsFocus(element: Element | null | undefined): boolean {
  return Boolean(element?.contains(document.activeElement))
}

export function handFocusTo(element: HTMLElement | null | undefined): void {
  element?.focus({ preventScroll: true })
}

export function focusMark(): () => boolean {
  const at = document.activeElement
  return () => document.activeElement === at
}
