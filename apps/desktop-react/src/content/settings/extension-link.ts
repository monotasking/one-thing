import { create } from 'zustand'

interface ExtensionLinkState {
  readonly extension: string | null
}

export const useExtensionLink = create<ExtensionLinkState>(() => ({ extension: null }))

export function openSettingsExtension(id: string): void {
  useExtensionLink.setState({ extension: id })
  void import('./store').then((m) => m.openSettingsPage('extensions'))
}

export function takeExtensionLink(): string | null {
  const id = useExtensionLink.getState().extension
  if (id !== null) useExtensionLink.setState({ extension: null })
  return id
}
