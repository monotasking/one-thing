import { useEffect, useState } from 'react'
import { Button } from '../../ui/Button'
import { Input } from '../../ui/Input'
import { PathText } from '../../ui/PathText'
import { Radio, RadioGroup } from '../../ui/Radio'
import { Switch } from '../../ui/Switch'
import { Tooltip } from '../../ui/Tooltip'
import { useAsyncPending, useQuery } from '../../data/kernel'
import { useHomeDir } from '../../data/home-dir'
import { notesPort } from '../../data/notes-port'
import {
  notesListQuery,
  notesPhaseOf,
  setDailyFormatMutation,
  setNoteFoldersMutation,
  setNoteSystemEnabledMutation,
  setPrimaryVaultMutation,
  setVaultEnabledMutation,
  setVaultSkillsMutation,
  startNotesSource,
  systemEnabledOf,
  systemStateOf,
} from '../../data/notes-source'
import { requestDirectory } from '../files/open-dir-hub'
import { useT } from '../../i18n'
import type { MessageKey, TFn } from '../../i18n'
import type { NoteSystemState, NoteVaultDto } from '@shared/ipc/notes'
import shared from './Settings.module.css'
import s from './NotesSettings.module.css'

const OBSIDIAN = 'obsidian'

const STATE_KEY: Record<NoteSystemState, MessageKey> = {
  running: 'notes.stateRunning',
  'not-running': 'notes.stateNotRunning',
  'cli-not-registered': 'notes.stateCliNotRegistered',
  'not-installed': 'notes.stateNotInstalled',
}

export function NotesSettings() {
  const t = useT()
  const { data, error } = useQuery(notesListQuery)
  const phase = notesPhaseOf(data, error)

  useEffect(() => {
    void notesListQuery.ensure()
    void startNotesSource()
  }, [])

  if (phase === 'loading') return <div className={shared.sectionNote}>{t('notes.loading')}</div>
  if (phase === 'error') {
    return (
      <div className={s.errorRow}>
        <span className={shared.sectionNote}>{t('notes.loadFailed')}</span>
        <Button onClick={() => void notesListQuery.refetch()}>{t('notes.retry')}</Button>
      </div>
    )
  }

  return (
    <>
      <ObsidianSection t={t} />
      <FoldersSection t={t} />
    </>
  )
}


function ObsidianSection({ t }: { t: TFn }) {
  const data = useQuery(notesListQuery).data
  const busy = useAsyncPending(setNoteSystemEnabledMutation)
  const state = systemStateOf(data, OBSIDIAN)
  const enabled = systemEnabledOf(data, OBSIDIAN)
  const vaults = (data?.vaults ?? []).filter((v) => v.system === OBSIDIAN)

  return (
    <div className={shared.section}>
      <h3 className={shared.sectionTitle}>{t('settings.notesObsidian')}</h3>
      <div className={shared.sectionNote} data-testid="notes-obsidian-state">{t(STATE_KEY[state])}</div>

      <div className={shared.settingRow}>
        <div className={shared.settingRowLabel}>{t('notes.useObsidianVaults')}</div>
        <Switch
          checked={enabled}
          disabled={!data || busy}
          onChange={(next) =>
            void setNoteSystemEnabledMutation.run({ systemId: OBSIDIAN, enabled: next })}
          label={t('notes.useObsidianVaults')}
        />
      </div>

      
      {state === 'not-installed'
        ? null
        : vaults.length === 0
          ? <div className={shared.sectionNote}>{t('notes.vaultsEmpty')}</div>
          : (
            <RadioGroup
              className={s.vaults}
              value={vaults.find((v) => v.primary)?.id ?? ''}
              onChange={(id) => void setPrimaryVaultMutation.run(id)}
              label={t('notes.vaultPrimary')}
              data-testid="notes-vaults"
            >
              {vaults.map((vault) => (
                <VaultRow key={vault.id} t={t} vault={vault} systemEnabled={enabled} />
              ))}
            </RadioGroup>
            )}
    </div>
  )
}

function VaultRow({ t, vault, systemEnabled }: {
  t: TFn
  vault: NoteVaultDto
  systemEnabled: boolean
}) {
  const home = useHomeDir()
  const togglingEnabled = useAsyncPending(setVaultEnabledMutation)
  const togglingSkills = useAsyncPending(setVaultSkillsMutation)
  const settingPrimary = useAsyncPending(setPrimaryVaultMutation)

  const off = !systemEnabled || !vault.enabled

  return (
    <div className={off ? `${s.vaultRow} ${s.vaultRowOff}` : s.vaultRow} data-testid={`notes-vault-${vault.id}`}>
      <div className={s.vaultIdentity}>
        <div className={s.vaultName}>{vault.name}</div>
        <div className={s.vaultPath}>
          <PathText path={vault.root} home={home} />
          
          {vault.open ? null : <span className={s.vaultNotOpen}>{t('notes.vaultNotOpen')}</span>}
        </div>
      </div>
      <div className={s.vaultActions}>
        <Switch
          checked={vault.enabled}
          disabled={!systemEnabled || togglingEnabled}
          onChange={(next) => void setVaultEnabledMutation.run({ vaultId: vault.id, enabled: next })}
          label={`${t('notes.vaultEnabled')} · ${vault.name}`}
        />
        <Tooltip content={t('notes.vaultSkillsHint')}>
          <span className={s.vaultAction}>
            <Switch
              checked={vault.skills}
              disabled={off || togglingSkills}
              onChange={(next) => void setVaultSkillsMutation.run({ vaultId: vault.id, skills: next })}
              label={`${t('notes.vaultSkills')} · ${vault.name}`}
            />
          </span>
        </Tooltip>
        <Tooltip content={t('notes.vaultPrimaryHint')}>
          <span className={s.vaultAction}>
            <Radio
              value={vault.id}
              disabled={off || settingPrimary}
              label={`${t('notes.vaultPrimary')} · ${vault.name}`}
            />
          </span>
        </Tooltip>
        
      </div>
    </div>
  )
}


export type FolderRejection = 'notes.folderMissing' | 'notes.folderIsVault'

export function isKnownVault(vaults: readonly NoteVaultDto[], root: string): boolean {
  const normalized = root.replace(/\/+$/, '')
  return vaults.some((vault) => vault.root.replace(/\/+$/, '') === normalized)
}

function FoldersSection({ t }: { t: TFn }) {
  const data = useQuery(notesListQuery).data
  const home = useHomeDir()
  const savingFolders = useAsyncPending(setNoteFoldersMutation)
  const [rejection, setRejection] = useState<FolderRejection | null>(null)
  const [checking, setChecking] = useState(false)

  const folders = data?.folders ?? []

  const add = (): void => {
    setRejection(null)
    void requestDirectory((picked) => void accept(picked))
  }

  const accept = async (picked: string): Promise<void> => {
    setChecking(true)
    try {
      const port = await notesPort()
      const stat = await port.stat(picked)
      if (!stat.success || stat.type !== 'directory' || stat.path === undefined) {
        setRejection('notes.folderMissing')
        return
      }
      if (isKnownVault(data?.vaults ?? [], stat.path)) {
        setRejection('notes.folderIsVault')
        return
      }
      if (folders.includes(stat.path)) return
      await setNoteFoldersMutation.run([...folders, stat.path])
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className={shared.section}>
      <h3 className={shared.sectionTitle}>{t('settings.notesFolders')}</h3>
      <div className={shared.sectionNote}>{t('notes.foldersHint')}</div>

      {folders.length === 0
        ? <div className={shared.sectionNote} data-testid="notes-folders-empty">{t('notes.foldersEmpty')}</div>
        : (
          <div className={s.folders} data-testid="notes-folders">
            {folders.map((folder) => (
              <div key={folder} className={s.folderRow}>
                <span className={s.folderPath}><PathText path={folder} home={home} /></span>
                <Button
                  disabled={savingFolders}
                  onClick={() => void setNoteFoldersMutation.run(folders.filter((f) => f !== folder))}
                >
                  {t('notes.folderRemove')}
                </Button>
              </div>
            ))}
          </div>
          )}

      
      {rejection === null
        ? null
        : <div className={s.folderError} data-testid="notes-folder-error">{t(rejection)}</div>}

      <div>
        <Button variant="secondary" disabled={savingFolders || checking} onClick={add} data-testid="notes-folder-add">
          {t('notes.folderAdd')}
        </Button>
      </div>

      
      {folders.length === 0 ? null : <DailyFormatRow t={t} value={data?.dailyFormat ?? ''} />}
    </div>
  )
}

function DailyFormatRow({ t, value }: { t: TFn; value: string }) {
  const saving = useAsyncPending(setDailyFormatMutation)
  const [draft, setDraft] = useState(value)
  const [known, setKnown] = useState(value)

  if (value !== known) {
    setKnown(value)
    setDraft(value)
  }

  const commit = (): void => {
    if (draft === value) return
    void setDailyFormatMutation.run(draft)
  }

  return (
    <div className={shared.settingRow}>
      <div>
        <div className={shared.settingRowLabel}>{t('notes.dailyFormat')}</div>
        <div className={shared.settingRowHint}>{t('notes.dailyFormatHint')}</div>
      </div>
      <Input
        className={s.dailyFormatInput}
        value={draft}
        onValueChange={setDraft}
        disabled={saving}
        aria-label={t('notes.dailyFormat')}
        data-testid="notes-daily-format"
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            commit()
          }
        }}
      />
    </div>
  )
}
