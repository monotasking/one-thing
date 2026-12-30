import type { Logger } from '@onething/backend-next/logging'
import type { Provider } from '@onething/backend-next/provider'

export interface ProviderOptions {
  enabled(spaceId: string, providerId: string): boolean | null
  baseUrl(spaceId: string, providerId: string): string | null
}

export type ProviderAnnouncement = 'registered' | 'signed-in' | 'removed'

export type ProviderWatcher = (spaceId: string, provider: Provider, reason: ProviderAnnouncement) => void

export interface ProviderHooks {
  useOptions(options: ProviderOptions): () => void
  enabled(spaceId: string, providerId: string): boolean | null
  baseUrl(spaceId: string, providerId: string): string | null
  optionsChanged(spaceId: string | null): void
  onOptionsChange(listener: (spaceId: string | null) => void): () => void
  onBaseUrlChange(spaceId: string, providerId: string, listener: () => void): () => void
  announce(spaceId: string, provider: Provider, reason: ProviderAnnouncement): void
  watch(watcher: ProviderWatcher): () => void
}

export function createProviderHooks(log: Logger): ProviderHooks {
  const slot: { options: ProviderOptions | null } = { options: null }
  const optionListeners = new Set<(spaceId: string | null) => void>()
  const watchers = new Set<ProviderWatcher>()
  const tell = <T>(listeners: Iterable<T>, call: (listener: T) => void): void => {
    for (const listener of [...listeners]) {
      try {
        call(listener)
      } catch (err) {
        log.warn('provider hook listener failed', { err })
      }
    }
  }
  const read = <T>(fallback: T, ask: (options: ProviderOptions) => T): T => {
    if (slot.options === null) return fallback
    try {
      return ask(slot.options)
    } catch (err) {
      log.warn('provider options unreadable, using defaults', { err })
      return fallback
    }
  }
  const optionsChanged = (spaceId: string | null): void => { tell(optionListeners, (listener) => { listener(spaceId) }) }
  const onOptionsChange = (listener: (spaceId: string | null) => void): (() => void) => {
    optionListeners.add(listener)
    return () => { optionListeners.delete(listener) }
  }
  const baseUrl = (spaceId: string, providerId: string): string | null => read(null, (options) => options.baseUrl(spaceId, providerId))
  return {
    useOptions: (options) => {
      slot.options = options
      optionsChanged(null)
      return () => {
        if (slot.options !== options) return
        slot.options = null
        optionsChanged(null)
      }
    },
    enabled: (spaceId, providerId) => read<boolean | null>(true, (options) => options.enabled(spaceId, providerId)),
    baseUrl,
    optionsChanged,
    onOptionsChange,
    onBaseUrlChange: (spaceId, providerId, listener) => {
      const seen = { baseUrl: baseUrl(spaceId, providerId) }
      return onOptionsChange((changed) => {
        if (changed !== null && changed !== spaceId) return
        const now = baseUrl(spaceId, providerId)
        if (now === seen.baseUrl) return
        seen.baseUrl = now
        listener()
      })
    },
    announce: (spaceId, provider, reason) => { tell(watchers, (watcher) => { watcher(spaceId, provider, reason) }) },
    watch: (watcher) => {
      watchers.add(watcher)
      return () => { watchers.delete(watcher) }
    },
  }
}
