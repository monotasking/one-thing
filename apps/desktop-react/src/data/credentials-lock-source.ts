import { create } from 'zustand'
import type { CredentialsLockReason, CredentialsStatusPayload } from '@shared/ipc/spaces'
import { t } from '../i18n'
import type { MessageKey } from '../i18n'
import { notify, retractNotify } from '../services/notify'
import { credentialsPort } from './credentials-port'


interface CredentialsLockState {
  status: CredentialsStatusPayload | null
  retrying: boolean
}

export const useCredentialsLock = create<CredentialsLockState>(() => ({ status: null, retrying: false }))

export function useCredentialsLocked(): boolean {
  return useCredentialsLock((state) => state.status?.state === 'locked')
}

export function useCredentialsLoading(): boolean {
  return useCredentialsLock((state) => state.status?.state === 'loading' || state.status?.reason === 'loading')
}

export function useCredentialsTier(): CredentialsStatusPayload['tier'] | null {
  return useCredentialsLock((state) => state.status?.tier ?? null)
}

const REASON_LINES: Partial<Record<CredentialsLockReason, MessageKey>> = {
  'keychain-timeout': 'credentials.reasonTimeout',
  'keychain-denied': 'credentials.reasonDenied',
  'key-missing': 'credentials.reasonKeyMissing',
  'keychain-failed': 'credentials.reasonKeychainFailed',
  'legacy-safestorage': 'credentials.reasonLegacySafeStorage',
}

export function credentialsLockReasonLine(reason: CredentialsLockReason | undefined): string | undefined {
  const key = reason ? REASON_LINES[reason] : undefined
  return key ? t(key) : undefined
}

const banner: { recordId: string | null; reason: CredentialsLockReason | undefined } = { recordId: null, reason: undefined }

function showBanner(status: CredentialsStatusPayload): void {
  if (banner.recordId && banner.reason === status.reason) return
  if (banner.recordId) retractNotify(banner.recordId)
  banner.reason = status.reason
  banner.recordId = notify(
    {
      level: 'error',
      title: t('credentials.lockedBanner'),
      ...(credentialsLockReasonLine(status.reason) ? { body: credentialsLockReasonLine(status.reason) } : {}),
      source: 'credentials',
    },
    { action: { label: t('credentials.retry'), onClick: () => void retryCredentialsUnlock() } },
  )
}

function hideBanner(): void {
  if (banner.recordId) retractNotify(banner.recordId)
  banner.recordId = null
  banner.reason = undefined
}

export function receiveCredentialsStatus(status: CredentialsStatusPayload): void {
  useCredentialsLock.setState({ status })
  if (status.state === 'locked' && status.reason !== 'loading') showBanner(status)
  else hideBanner()
}

export async function retryCredentialsUnlock(): Promise<void> {
  if (useCredentialsLock.getState().retrying) return
  useCredentialsLock.setState({ retrying: true })
  try {
    const p = await credentialsPort()
    const response = await p.unlock()
    if (response.success && response.status) receiveCredentialsStatus(response.status)
  } catch {
  } finally {
    useCredentialsLock.setState({ retrying: false })
  }
}

let unsubscribe: (() => void) | undefined
let starting: Promise<void> | undefined

export function startCredentialsLock(): Promise<void> {
  if (unsubscribe || starting) return starting ?? Promise.resolve()
  starting = (async () => {
    try {
      const p = await credentialsPort()
      await p.ready()
      unsubscribe = p.onLockPush(receiveCredentialsStatus)
      const response = await p.status()
      if (response.success && response.status) receiveCredentialsStatus(response.status)
    } catch {
    } finally {
      starting = undefined
    }
  })()
  return starting
}

export function stopCredentialsLock(): void {
  unsubscribe?.()
  unsubscribe = undefined
  starting = undefined
  hideBanner()
  useCredentialsLock.setState({ status: null, retrying: false })
}

if (import.meta.hot) {
  import.meta.hot.dispose(stopCredentialsLock)
}
