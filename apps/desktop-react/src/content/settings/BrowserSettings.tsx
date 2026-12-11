import { useEffect, useRef, useState } from 'react'
import { Trash2 } from '../../components/icons'
import { AsyncButton } from '../../ui/AsyncButton'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { Input } from '../../ui/Input'
import { Select } from '../../ui/Select'
import { Switch } from '../../ui/Switch'
import { Tooltip } from '../../ui/Tooltip'
import { useAsyncPending, useQuery } from '../../data/kernel'
import { COPY_FEEDBACK_MS } from '../../components/motion'
import { copyText } from '../../services/clipboard'
import { announce } from '../../ui/a11y/live-region'
import {
  addBrowserProfile,
  browserSettingsQuery,
  chromeDevtoolsMcpSnippet,
  installChromeDevtoolsMcpMutation,
  removeBrowserProfile,
  renameBrowserProfile,
  saveBrowserProfilesMutation,
  setBrowserCdpEnabledMutation,
  setBrowserSearchEngineMutation,
  setDefaultBrowserProfile,
  type BrowserProfileTableView,
} from '../../data/browser-settings-source'
import { BROWSER_SEARCH_ENGINES } from '../../browser/omnibox'
import { useT } from '../../i18n'
import type { TFn } from '../../i18n'
import shared from './Settings.module.css'
import s from './BrowserSettings.module.css'
import { AlertDialog } from '../../ui/AlertDialog'

export function BrowserSettings() {
  const t = useT()
  const { data, error, phase } = useQuery(browserSettingsQuery)

  useEffect(() => {
    void browserSettingsQuery.ensure()
  }, [])

  const toggling = useAsyncPending(setBrowserCdpEnabledMutation)
  const savingProfiles = useAsyncPending(saveBrowserProfilesMutation)

  const [copied, setCopied] = useState(false)
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(copiedTimer.current), [])

  const [doomed, setDoomed] = useState<{ id: string; name: string } | null>(null)

  const enabled = data?.enabled === true
  const port = data?.port
  const installed = data?.mcpInstalled === true

  const copySnippet = () => {
    if (port === undefined) return
    void copyText(chromeDevtoolsMcpSnippet(port)).then((ok) => {
      setCopied(ok)
      announce(t(ok ? 'common.copied' : 'common.copyFailed'))
      clearTimeout(copiedTimer.current)
      copiedTimer.current = setTimeout(() => setCopied(false), COPY_FEEDBACK_MS)
    })
  }

  const table: BrowserProfileTableView | null = data
    ? { profiles: data.profiles, defaultProfile: data.defaultProfile }
    : null

  const save = (next: BrowserProfileTableView): void => {
    void saveBrowserProfilesMutation.run(next)
  }

  return (
    <>
      <div className={shared.settingRow} data-testid="browser-cdp-row">
        <div>
          <div className={shared.settingRowLabel}>{t('browser.cdpLabel')}</div>
          <div className={shared.settingRowHint}>{t('browser.cdpHint')}</div>
        </div>
        <Switch
          checked={enabled}
          disabled={!data || toggling}
          onChange={(next) => void setBrowserCdpEnabledMutation.run(next)}
          label={t('browser.cdpLabel')}
        />
      </div>

      
      {error ? (
        <div className={shared.settingRowNote}>{`${t('browser.loadFailed')} · ${error}`}</div>
      ) : null}

      
      {enabled && phase !== 'initial' && port !== undefined ? (
        <>
          <div className={s.actions} data-testid="browser-cdp-actions">
            <AsyncButton
              action={installChromeDevtoolsMcpMutation}
              pendingLabel={t('browser.mcpInstalling')}
              disabled={installed}
              onClick={() => void installChromeDevtoolsMcpMutation.run()}
            >
              {t(installed ? 'browser.mcpInstalled' : 'browser.mcpInstall')}
            </AsyncButton>

            <Tooltip content={t('browser.copyConfigTip')}>
              <Button onClick={copySnippet}>
                {t(copied ? 'common.copied' : 'browser.copyConfig')}
              </Button>
            </Tooltip>
          </div>

          {installed ? (
            <div className={s.done}>{t('browser.mcpInstalledNote')}</div>
          ) : null}

          <div className={shared.sectionNote}>{t('browser.cdpPortNote', { port })}</div>
          <div className={shared.sectionNote}>{t('browser.newPageNote')}</div>
        </>
      ) : null}

      
      {table ? (
        <div className={shared.settingRow} data-testid="browser-search-engine-row">
          <div>
            <div className={shared.settingRowLabel}>{t('browser.searchEngineLabel')}</div>
            <div className={shared.settingRowHint}>{t('browser.searchEngineHint')}</div>
          </div>
          <Select
            size="sm"
            label={t('browser.searchEngineLabel')}
            value={data!.searchEngine}
            options={BROWSER_SEARCH_ENGINES.map((engine) => ({
              value: engine.id,
              label: engine.name,
            }))}
            onChange={(next) => void setBrowserSearchEngineMutation.run(next)}
          />
        </div>
      ) : null}

      
      {table ? (
        <div className={s.profiles} data-testid="browser-profiles">
          <div className={shared.settingRowLabel}>{t('browser.profilesLabel')}</div>
          <div className={shared.settingRowHint}>{t('browser.profilesHint')}</div>

          {table.profiles.map((profile) => (
            <ProfileRow
              key={profile.id}
              profile={profile}
              deletable={table.profiles.length > 1}
              busy={savingProfiles}
              onRename={(name) => save(renameBrowserProfile(table, profile.id, name))}
              onDelete={() => setDoomed({ id: profile.id, name: profileDisplayName(profile, t) })}
            />
          ))}

          
          {table.profiles.length > 1 ? (
            <div className={shared.settingRow} data-testid="browser-default-profile-row">
              <div className={shared.settingRowLabel}>{t('browser.defaultProfileLabel')}</div>
              <Select
                size="sm"
                label={t('browser.defaultProfileLabel')}
                value={table.defaultProfile}
                disabled={savingProfiles}
                options={table.profiles.map((profile) => ({
                  value: profile.id,
                  label: profileDisplayName(profile, t),
                }))}
                onChange={(next) => save(setDefaultBrowserProfile(table, next))}
              />
            </div>
          ) : null}

          <div className={s.actions}>
            <Button variant="secondary"
              disabled={savingProfiles}
              onClick={() => save(addBrowserProfile(table, ''))}
              data-testid="browser-profile-add"
            >
              {t('browser.profileAdd')}
            </Button>
          </div>
        </div>
      ) : null}

      
      <AlertDialog
        open={doomed !== null}
        onClose={() => setDoomed(null)}
        title={t('browser.profileDeleteTitle', { name: doomed?.name ?? '' })}
        description={t('browser.profileDeleteBody')}
        footer={
          <>
            <Button variant="outline" size="md" onClick={() => setDoomed(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              size="md"
              onClick={() => {
                if (table && doomed) save(removeBrowserProfile(table, doomed.id))
                setDoomed(null)
              }}
              data-testid="browser-profile-delete-confirm"
            >
              {t('browser.profileDeleteConfirm')}
            </Button>
          </>
        }
      />
    </>
  )
}

function ProfileRow({
  profile,
  deletable,
  busy,
  onRename,
  onDelete,
}: {
  profile: { id: string; name: string }
  deletable: boolean
  busy: boolean
  onRename: (name: string) => void
  onDelete: () => void
}) {
  const t = useT()
  const [draft, setDraft] = useState<string | null>(null)
  const value = draft ?? profile.name

  return (
    <div className={s.profileRow} data-testid="browser-profile-row" data-profile-id={profile.id}>
      <Input
        size="sm"
        className={s.profileName}
        value={value}
        onValueChange={setDraft}
        placeholder={profileDisplayName(profile, t)}
        aria-label={t('browser.profileName')}
        onBlur={() => {
          setDraft(null)
          if (draft === null || draft === profile.name) return
          onRename(draft)
        }}
      />
      {deletable ? (
        <IconButton
          icon={Trash2}
          size="xs"
          label={t('browser.profileDelete')}
          disabled={busy}
          onClick={onDelete}
          testId="browser-profile-delete"
        />
      ) : null}
    </div>
  )
}

export function profileDisplayName(profile: { id: string; name: string }, t: TFn): string {
  return profile.name.trim() || t('browser.profileDefaultName')
}
