import {
  settingsRouter,
  DEFAULT_PET_CHATTINESS,
  type AppSettings,
  type GetSettingsResponse,
  type PetChattinessSetting,
  type SaveSettingsResponse,
} from '@shared/ipc/settings'
import { t } from '../i18n'
import { notify } from '../services/notify'
import { createMutation, createQuery, type Mutation } from './kernel'


export interface PetSettingsPort {
  ready(): Promise<unknown>
  readSettings(): Promise<GetSettingsResponse>
  saveSettings(settings: AppSettings): Promise<SaveSettingsResponse>
}

let port: PetSettingsPort | undefined
let pending: Promise<PetSettingsPort> | undefined

export function configurePetSettingsPort(next: PetSettingsPort | undefined): void {
  port = next
  pending = undefined
}

async function realPort(): Promise<PetSettingsPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const api = client.api(settingsRouter)
  return {
    ready: () => whenConnected(),
    readSettings: () => api.getSettings({}),
    saveSettings: (settings) => api.saveSettings(settings),
  }
}

function petSettingsPort(): Promise<PetSettingsPort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}

export const PET_CHATTINESS_LEVELS: readonly PetChattinessSetting[] = ['quiet', 'balanced', 'chatty']

export function chattinessOf(settings: Pick<AppSettings, 'pets'> | undefined): PetChattinessSetting {
  const value = settings?.pets?.chattiness
  return value !== undefined && PET_CHATTINESS_LEVELS.includes(value) ? value : DEFAULT_PET_CHATTINESS
}

async function readFresh(): Promise<AppSettings> {
  const p = await petSettingsPort()
  await p.ready()
  const response = await p.readSettings()
  if (!response.success || !response.settings) throw new Error(response.error || 'settings.getSettings 未成功')
  return response.settings
}

export const petChattinessQuery = createQuery<PetChattinessSetting>('pet.chattiness', async () =>
  chattinessOf(await readFresh()),
)

export const setPetChattinessMutation: Mutation<PetChattinessSetting, void> = createMutation<PetChattinessSetting, void>(
  'pet.setChattiness',
  {
    optimistic: (level) => petChattinessQuery.patch(level),
    run: async (level) => {
      const current = await readFresh()
      const p = await petSettingsPort()
      const response = await p.saveSettings({ ...current, pets: { ...current.pets, chattiness: level } })
      if (!response.success) throw new Error(response.error || 'settings.saveSettings 未成功')
    },
    onError: (error) => {
      notify({
        level: 'error',
        source: 'settings.pets',
        title: t('pet.settings.chattinessSaveFailed'),
        body: error.message,
        detail: error.message,
      })
    },
  },
)

export function resetPetSettingsSource(): void {
  petChattinessQuery.reset()
  setPetChattinessMutation.reset()
}

if (import.meta.hot) {
  import.meta.hot.dispose(resetPetSettingsSource)
}
