import { createMutation, createQuery, type Mutation } from './kernel'
import { notesPort } from './notes-port'
import { notify } from '../services/notify'
import { t } from '../i18n'
import type { AppSettings, NotesSettings } from '@shared/ipc/settings'
import type { NoteSystemState, NotesListResponse } from '@shared/ipc/notes'


const EMPTY_NOTES: NotesSettings = {
  systems: {},
  vaults: {},
  folders: [],
  dailyFormat: '',
}

export const notesListQuery = createQuery<NotesListResponse>('notes.list', async () => {
  const port = await notesPort()
  await port.ready()
  return await port.list()
})

export function systemStateOf(
  data: NotesListResponse | undefined,
  systemId: string,
): NoteSystemState {
  return data?.systems?.[systemId]?.state ?? 'not-installed'
}

export function systemEnabledOf(
  data: NotesListResponse | undefined,
  systemId: string,
): boolean {
  return data?.systems?.[systemId]?.enabled !== false
}

export type NotesPhase = 'loading' | 'ready' | 'error'

export function notesPhaseOf(
  data: NotesListResponse | undefined,
  error: string | undefined,
): NotesPhase {
  if (data !== undefined) return 'ready'
  return error === undefined ? 'loading' : 'error'
}

export function notesOf(settings: Pick<AppSettings, 'notes'>): NotesSettings {
  return settings.notes ?? EMPTY_NOTES
}

type NotesPatch<I> = (notes: NotesSettings, input: I) => NotesSettings

function notesWrite<I>(
  name: string,
  patch: NotesPatch<I>,
  optimistic?: (data: NotesListResponse, input: I) => NotesListResponse,
): Mutation<I, void> {
  return createMutation<I, void>(name, {
    optimistic: optimistic === undefined
      ? undefined
      : (input) => notesListQuery.patch((prev) => (prev ? optimistic(prev, input) : prev)),
    run: async (input) => {
      const port = await notesPort()
      const current = await port.readSettings()
      if (!current.success || !current.settings) {
        throw new Error(current.error || t('notes.saveFailed'))
      }
      const response = await port.saveSettings({
        ...current.settings,
        notes: patch(notesOf(current.settings), input),
      })
      if (!response.success) throw new Error(response.error || t('notes.saveFailed'))
    },
    onError: (error) => {
      notify({
        level: 'error',
        source: 'settings.notes',
        title: t('notes.saveFailed'),
        body: error.message,
        detail: error.message,
      })
    },
    settle: () => notesListQuery.invalidate(),
  })
}

export const setNoteSystemEnabledMutation: Mutation<{ systemId: string; enabled: boolean }, void> =
  notesWrite(
    'notes.setSystemEnabled',
    (notes, { systemId, enabled }) => ({
      ...notes,
      systems: { ...notes.systems, [systemId]: { ...notes.systems?.[systemId], enabled } },
    }),
  )

export const setVaultEnabledMutation: Mutation<{ vaultId: string; enabled: boolean }, void> =
  notesWrite(
    'notes.setVaultEnabled',
    (notes, { vaultId, enabled }) => ({
      ...notes,
      vaults: { ...notes.vaults, [vaultId]: { ...notes.vaults?.[vaultId], enabled } },
    }),
    (data, { vaultId, enabled }) => ({
      ...data,
      vaults: data.vaults.map((v) => (v.id === vaultId ? { ...v, enabled } : v)),
    }),
  )

export const setVaultSkillsMutation: Mutation<{ vaultId: string; skills: boolean }, void> =
  notesWrite(
    'notes.setVaultSkills',
    (notes, { vaultId, skills }) => ({
      ...notes,
      vaults: { ...notes.vaults, [vaultId]: { ...notes.vaults?.[vaultId], skills } },
    }),
    (data, { vaultId, skills }) => ({
      ...data,
      vaults: data.vaults.map((v) => (v.id === vaultId ? { ...v, skills } : v)),
    }),
  )

export const setPrimaryVaultMutation: Mutation<string, void> = notesWrite<string>(
  'notes.setPrimaryVault',
  (notes, primaryVaultId) => ({ ...notes, primaryVaultId }),
  (data, primaryVaultId) => ({
    ...data,
    vaults: data.vaults.map((v) => ({ ...v, primary: v.id === primaryVaultId })),
  }),
)

export const setNoteFoldersMutation: Mutation<string[], void> = notesWrite<string[]>(
  'notes.setFolders',
  (notes, folders) => ({ ...notes, folders }),
  (data, folders) => ({ ...data, folders }),
)

export const setDailyFormatMutation: Mutation<string, void> = notesWrite<string>(
  'notes.setDailyFormat',
  (notes, dailyFormat) => ({ ...notes, dailyFormat }),
)

let unsubscribe: (() => void) | undefined
let starting: Promise<void> | undefined

export function startNotesSource(): Promise<void> {
  starting ??= (async () => {
    const port = await notesPort()
    await port.ready()
    unsubscribe?.()
    unsubscribe = port.onSettingsChanged(() => {
      void notesListQuery.invalidate()
    })
  })().catch(() => {
  })
  return starting
}

export function resetNotesSourceForTest(): void {
  unsubscribe?.()
  unsubscribe = undefined
  starting = undefined
  notesListQuery.reset()
  setNoteSystemEnabledMutation.reset()
  setVaultEnabledMutation.reset()
  setVaultSkillsMutation.reset()
  setPrimaryVaultMutation.reset()
  setNoteFoldersMutation.reset()
  setDailyFormatMutation.reset()
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    resetNotesSourceForTest()
  })
}
