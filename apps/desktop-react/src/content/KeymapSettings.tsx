import { useEffect, useRef, useState } from 'react'
import { Download, Plus, RotateCcw, Search, Upload, X } from '../components/icons'
import { Button } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import { Input } from '../ui/Input'
import { Kbd } from '../ui/Kbd'
import { MenuItem, MenuSeparator } from '../ui/Menu'
import { Reveal, REVEAL_SCOPE } from '../ui/Reveal'
import { findItem } from '../stage/items'
import { TOGGLE_COMMAND_PREFIX } from '../keymap/commands'
import { resolveIcon } from '../components/icons'
import { Row, RowEmpty, RowGroup } from '../ui/RowGroup'
import { Select } from '../ui/Select'
import { focusTree } from '../focus/registry'
import { useT } from '../i18n'
import { KEYMAP_GROUPS, keymapGroupOf } from '../keymap/groups'
import { claimantsOf, scopeLabelKeyOf } from '../keymap/scopes'
import { useKeymapStore, useKeymapState, currentKeymapPlatform } from '../keymap/store'
import { importVscodeKeybindings } from '../keymap/import-vscode'
import { parseProfileJson, profileFromState, serializeProfile } from '../keymap/profile-io'
import { downloadJsonFile, keymapProfileFileName } from '../keymap/profile-file'
import {
  KEYMAP_COMMANDS,
  activeProfile,
  effectiveCombos,
  findCommand,
  formatCombo,
  hasOverride,
  listProfiles,
  recordKey,
  sharedChordOf,
} from '../keymap/transitions'
import type { Combo, CommandId, KeymapCommand } from '../keymap/types'
import { MoreMenu } from './settings/MoreMenu'
import { SettingsBlock, SettingsPage } from './settings/SettingsPage'
import s from './KeymapSettings.module.css'

type ImportSummary =
  | { kind: 'imported'; name: string; accepted: number; unknown: string[]; bad: string[]; when: string[] }
  | { kind: 'exported'; name: string }
  | { kind: 'failed'; reason: 'read' | 'json' | 'shape' | 'export' }

function iconOfCommand(id: string) {
  const item = id.startsWith(TOGGLE_COMMAND_PREFIX) ? findItem(id.slice(TOGGLE_COMMAND_PREFIX.length)) : undefined
  return item ? resolveIcon(item.icon) : undefined
}

export function KeymapSettings() {
  const t = useT()
  const keymap = useKeymapState()
  const bind = useKeymapStore((st) => st.bind)
  const removeCombo = useKeymapStore((st) => st.removeCombo)
  const unbind = useKeymapStore((st) => st.unbind)
  const reset = useKeymapStore((st) => st.reset)
  const resetAll = useKeymapStore((st) => st.resetAll)
  const setProfile = useKeymapStore((st) => st.setProfile)
  const addUserProfile = useKeymapStore((st) => st.addUserProfile)

  const [query, setQuery] = useState('')
  const [recording, setRecording] = useState<CommandId | null>(null)
  const [taken, setTaken] = useState<{ combo: Combo; by: CommandId } | null>(null)
  const [summary, setSummary] = useState<ImportSummary | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const platform = currentKeymapPlatform()
  const profile = activeProfile(keymap)

  useEffect(() => {
    if (!recording) return

    return focusTree.capture((e) => {
      const outcome = recordKey(e, platform)
      if (outcome.kind === 'ignore') return true
      if (outcome.kind === 'cancel') stopRecording()
      else if (outcome.kind === 'unbind') {
        unbind(recording)
        stopRecording()
      } else {
        const conflict = bind(recording, outcome.combo)
        if (conflict) setTaken({ combo: outcome.combo, by: conflict.with })
        else stopRecording()
      }
      return true
    })
  }, [recording, bind, unbind, platform])

  function stopRecording(): void {
    setRecording(null)
    setTaken(null)
  }

  function assign(id: CommandId, combo: Combo): void {
    const conflict = bind(id, combo)
    if (conflict) setTaken({ combo, by: conflict.with })
    else stopRecording()
  }

  function takeOver(): void {
    if (!recording || !taken) return
    removeCombo(taken.by, taken.combo)
    assign(recording, taken.combo)
  }

  async function onFile(file: File): Promise<void> {
    let text: string
    try {
      text = await file.text()
    } catch {
      setSummary({ kind: 'failed', reason: 'read' })
      return
    }
    const fallback = file.name.replace(/\.json$/i, '') || t('keymap.myProfile')
    const looksVscode = text.trimStart().startsWith('[')
    const report = looksVscode
      ? importVscodeKeybindings(text, platform, fallback)
      : parseProfileJson(text, platform, fallback)
    if (!report.profile) {
      setSummary({ kind: 'failed', reason: report.error ?? 'shape' })
      return
    }
    addUserProfile(report.profile)
    setSummary({
      kind: 'imported',
      name: report.profile.name,
      accepted: report.accepted,
      unknown: report.unknownCommands,
      bad:
        'badChords' in report
          ? report.badChords.map((r) => `${r.chord} (${r.command})`)
          : report.badKeys.map((r) => `${r.key} (${r.command})`),
      when: 'ignoredWhen' in report ? report.ignoredWhen.map((r) => `${r.command} — ${r.when}`) : [],
    })
  }

  function onExport(): void {
    const name = profile && !profile.builtin ? profile.name : t('keymap.myProfile')
    const made = profileFromState(keymap, name)
    const ok = downloadJsonFile(keymapProfileFileName(name), serializeProfile(made, platform))
    setSummary(ok ? { kind: 'exported', name } : { kind: 'failed', reason: 'export' })
  }

  function summaryLines(): string[] {
    if (!summary) return []
    if (summary.kind === 'exported') return [t('keymap.exportDone', { name: summary.name })]
    if (summary.kind === 'failed') {
      if (summary.reason === 'read') return [t('keymap.importFailRead')]
      if (summary.reason === 'json') return [t('keymap.importFailJson')]
      if (summary.reason === 'export') return [t('keymap.exportFail')]
      return [t('keymap.importFailShape')]
    }
    const lines = [t('keymap.importDone', { name: summary.name, count: String(summary.accepted) })]
    if (summary.unknown.length > 0)
      lines.push(t('keymap.importUnknown', { list: summary.unknown.join('、') }))
    if (summary.bad.length > 0) lines.push(t('keymap.importBadChord', { list: summary.bad.join('、') }))
    if (summary.when.length > 0) lines.push(t('keymap.importWhen', { list: summary.when.join('、') }))
    return lines
  }

  const profileName = (id: string, name: string): string => (id === 'default' ? t('keymap.profileDefault') : name)
  const capsOf = (combo: Combo): readonly string[] => formatCombo(combo, platform)

  function matches(command: KeymapCommand): boolean {
    const wanted = query.trim().toLowerCase()
    if (!wanted) return true
    if (t(command.labelKey).toLowerCase().includes(wanted)) return true
    const keys = wanted.replace(/\s/g, '')
    return effectiveCombos(keymap, command.id).some((combo) => capsOf(combo).join('').toLowerCase().includes(keys))
  }

  function othersOnSameKey(command: KeymapCommand): string {
    const claimed = claimantsOf(keymap, command.id).map((scope) =>
      t('keymap.answerer', { scope: t(scopeLabelKeyOf(scope)), action: t('terminal.keyToPty') }),
    )
    const shared = sharedChordOf(keymap, command.id).map((other) =>
      t('keymap.sharedChord', { name: t(findCommand(other)?.labelKey ?? 'keymap.unbound') }),
    )
    return [...claimed, ...shared].join(' · ')
  }

  function editor() {
    return (
      <>
        {taken ? (
          <>
            <span className={s.taken} role="alert">
              {t('keymap.takenBy', {
                combo: capsOf(taken.combo).join(' '),
                name: t(findCommand(taken.by)?.labelKey ?? 'keymap.unbound'),
              })}
            </span>
            <Button onClick={takeOver}>{t('keymap.takeOver')}</Button>
          </>
        ) : (
          <span className={s.recording} role="status">
            {t('keymap.recording')}
          </span>
        )}
      </>
    )
  }

  function keys(command: KeymapCommand, name: string) {
    const combos = effectiveCombos(keymap, command.id)
    const recordingHere = recording === command.id
    const record = () => {
      setRecording(command.id)
      setTaken(null)
    }
    return (
      <>
        {combos.map((combo) => {
          const caps = capsOf(combo)
          const text = caps.join(' ')
          return (
            <span key={text} className={s.face}>
              {caps.map((cap) => (
                <Kbd key={cap}>{cap}</Kbd>
              ))}
              <span className={s.remove}>
                <IconButton
                  icon={X}
                  size="xs"
                  solid
                  tip={false}
                  label={t('keymap.removeKey', { name, combo: text })}
                  onClick={() => removeCombo(command.id, combo)}
                />
              </span>
            </span>
          )
        })}
        {recordingHere ? editor() : null}
        <Reveal key="record">
          <IconButton
            icon={recordingHere ? X : Plus}
            label={recordingHere ? t('common.cancel') : t('keymap.recordOf', { name })}
            onClick={recordingHere ? stopRecording : record}
            data-key-cancel={recordingHere ? command.id : undefined}
          />
        </Reveal>
        {hasOverride(keymap, command.id) && !recordingHere ? (
          <Reveal>
            <IconButton icon={RotateCcw} label={t('keymap.resetOf', { name })} onClick={() => reset(command.id)} />
          </Reveal>
        ) : null}
      </>
    )
  }

  const groups = KEYMAP_GROUPS.map((group) => ({
    ...group,
    commands: KEYMAP_COMMANDS.filter((command) => keymapGroupOf(command) === group.id && matches(command)),
  })).filter((group) => group.commands.length > 0)
  const lines = summaryLines()

  return (
    <SettingsPage
      titleKey="settings.sectionKeymap"
      actions={
        <>
          <Select
            label={t('keymap.profileLabel')}
            value={profile?.id ?? 'default'}
            options={listProfiles(keymap).map((p) => ({ value: p.id, label: profileName(p.id, p.name) }))}
            onChange={(id) => {
              setProfile(id)
              setSummary(null)
            }}
          />
          <MoreMenu label={t('place.more')} testId="keymap-more">
            {(close) => (
              <>
                <MenuItem
                  icon={Upload}
                  onClick={() => {
                    close()
                    fileRef.current?.click()
                  }}
                >
                  {t('keymap.import')}
                </MenuItem>
                <MenuItem
                  icon={Download}
                  onClick={() => {
                    close()
                    onExport()
                  }}
                >
                  {t('keymap.export')}
                </MenuItem>
                <MenuSeparator />
                <MenuItem
                  icon={RotateCcw}
                  disabled={Object.keys(keymap.overrides).length === 0}
                  onClick={() => {
                    close()
                    stopRecording()
                    resetAll()
                  }}
                >
                  {t('keymap.resetAll')}
                </MenuItem>
              </>
            )}
          </MoreMenu>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className={s.hiddenFile}
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) void onFile(file)
            }}
          />
        </>
      }
    >
      <Input
        type="search"
        value={query}
        onValueChange={setQuery}
        prefix={<Search strokeWidth={1.75} />}
        placeholder={t('keymap.searchPlaceholder')}
        aria-label={t('keymap.search')}
        data-testid="keymap-search"
      />
      {lines.length > 0 ? (
        <RowGroup>
          {lines.map((line) => (
            <Row key={line} label={<span role="status">{line}</span>} dense />
          ))}
        </RowGroup>
      ) : null}
      {groups.map((group) => (
        <SettingsBlock key={group.id} title={t(group.labelKey)}>
          <RowGroup>
            {group.commands.map((command) => {
              const name = t(command.labelKey)
              return (
                <Row key={command.id} icon={iconOfCommand(command.id)} label={name} help={othersOnSameKey(command)} dense {...REVEAL_SCOPE}>
                  <div className={s.slot} data-key-slot={command.id}>
                    {keys(command, name)}
                  </div>
                </Row>
              )
            })}
          </RowGroup>
        </SettingsBlock>
      ))}
      {groups.length === 0 ? (
        <RowGroup>
          <RowEmpty>{t('keymap.searchEmpty')}</RowEmpty>
        </RowGroup>
      ) : null}
    </SettingsPage>
  )
}
