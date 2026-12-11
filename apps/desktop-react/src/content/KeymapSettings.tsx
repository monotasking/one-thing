import { useEffect, useRef, useState } from 'react'
import { Plus, X } from '../components/icons'
import { Button } from '../ui/Button'
import { ButtonBase } from '../ui/ButtonBase'
import { IconButton } from '../ui/IconButton'
import { Kbd } from '../ui/Kbd'
import { Select } from '../ui/Select'
import { focusTree } from '../focus/registry'
import { useT } from '../i18n'
import { useKeymapStore, useKeymapState, currentKeymapPlatform } from '../keymap/store'
import { answerersOf, claimantsOf, scopeLabelKeyOf } from '../keymap/scopes'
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
  isProfileBound,
  listProfiles,
  recordKey,
  sharedChordOf,
} from '../keymap/transitions'
import type { Combo, KeymapCommand } from '../keymap/types'
import type { CommandId } from '../keymap/types'
import s from './settings/Settings.module.css'


type ImportSummary =
  | { kind: 'imported'; name: string; accepted: number; unknown: string[]; bad: string[]; when: string[] }
  | { kind: 'exported'; name: string }
  | { kind: 'failed'; reason: 'read' | 'json' | 'shape' | 'export' }

export function KeymapSettings() {
  const t = useT()
  const keymap = useKeymapState()
  const bind = useKeymapStore((st) => st.bind)
  const removeCombo = useKeymapStore((st) => st.removeCombo)
  const unbind = useKeymapStore((st) => st.unbind)
  const reset = useKeymapStore((st) => st.reset)
  const setProfile = useKeymapStore((st) => st.setProfile)
  const addUserProfile = useKeymapStore((st) => st.addUserProfile)

  const [recording, setRecording] = useState<CommandId | null>(null)
  const [conflict, setConflict] = useState<ReturnType<typeof bind>>(null)
  const [summary, setSummary] = useState<ImportSummary | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const platform = currentKeymapPlatform()
  const profile = activeProfile(keymap)

  useEffect(() => {
    if (!recording) return

    return focusTree.capture((e) => {
      const outcome = recordKey(e, platform)
      if (outcome.kind === 'ignore') return true
      if (outcome.kind === 'cancel') {
        setRecording(null)
        setConflict(null)
        return true
      }
      if (outcome.kind === 'unbind') {
        unbind(recording)
        setRecording(null)
        setConflict(null)
        return true
      }
      const taken = bind(recording, outcome.combo)
      if (taken) {
        setConflict(taken)
        return true
      }
      setRecording(null)
      setConflict(null)
      return true
    })
  }, [recording, bind, unbind, platform])

  function conflictLine(): string | null {
    if (!conflict) return null
    const name = t(findCommand(conflict.with)?.labelKey ?? 'keymap.unbound')
    if (conflict.rule === 'app') return t('keymap.conflictApp', { name })
    return t('keymap.conflictOverlap', { name, scope: t(scopeLabelKeyOf(conflict.scope)) })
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

  function keyFace(command: KeymapCommand, name: string, combo: Combo, index: number) {
    const caps = formatCombo(combo, platform)
    return (
      <span className={s.keyFace} key={index}>
        {caps.map((cap, i) => (
          <Kbd key={i}>{cap}</Kbd>
        ))}
        <IconButton
          icon={X}
          size="xs"
          tip={false}
          label={t('keymap.removeKey', { name, combo: caps.join(' ') })}
          onClick={() => removeCombo(command.id, combo)}
        />
      </span>
    )
  }

  function row(command: KeymapCommand) {
    const name = t(command.labelKey)
    const combos = effectiveCombos(keymap, command.id)
    const isRecording = recording === command.id
    const answerers = answerersOf(command.id).map((a) => ({
      key: `answer:${a.scope}`,
      text: t('keymap.answerer', { scope: t(scopeLabelKeyOf(a.scope)), action: t(a.labelKey) }),
    }))
    const claimants = claimantsOf(keymap, command.id).map((scope) => ({
      key: `claim:${scope}`,
      text: t('keymap.answerer', {
        scope: t(scopeLabelKeyOf(scope)),
        action: t('terminal.keyToPty'),
      }),
    }))
    const shared = sharedChordOf(keymap, command.id)
    const fromProfile =
      !hasOverride(keymap, command.id) && isProfileBound(profile, command.id) && profile !== undefined

    return (
      <div className={s.settingRow} key={command.id}>
        <div className={s.settingRowLabel}>{name}</div>
        <div className={s.keyRight}>
          {[...answerers, ...claimants].map((line) => (
            <span className={s.keyConflict} key={line.key}>
              {line.text}
            </span>
          ))}
          {fromProfile && (
            <span className={s.keyConflict}>
              {t('keymap.fromProfile', { name: profileName(profile?.id ?? '', profile?.name ?? '') })}
            </span>
          )}
          
          {shared.map((other) => (
            <span className={s.keyConflict} key={`shared:${other}`}>
              {t('keymap.sharedChord', { name: t(findCommand(other)?.labelKey ?? 'keymap.unbound') })}
            </span>
          ))}
          {isRecording && conflict && <span className={s.keyConflict}>{conflictLine()}</span>}
          
          <div
            className={isRecording ? `${s.keySlot} ${s.keySlotOn}` : s.keySlot}
            data-key-slot={command.id}
          >
            {isRecording ? (
              <span className={s.keyMuted}>{t('keymap.recording')}</span>
            ) : combos.length > 0 ? (
              combos.map((combo, ci) => keyFace(command, name, combo, ci))
            ) : (
              <span className={s.keyMuted}>{t('keymap.unbound')}</span>
            )}
            <ButtonBase
              className={s.keyAdd}
              aria-label={t('keymap.recordOf', { name })}
              onClick={() => {
                setRecording(command.id)
                setConflict(null)
              }}
            >
              <Plus size={12} />
            </ButtonBase>
          </div>
          {hasOverride(keymap, command.id) && (
            <Button variant="ghost"
              aria-label={t('keymap.resetOf', { name })}
              onClick={() => {
                reset(command.id)
                if (isRecording) {
                  setRecording(null)
                  setConflict(null)
                }
              }}
            >
              {t('keymap.reset')}
            </Button>
          )}
        </div>
      </div>
    )
  }

  function profileName(id: string, name: string): string {
    return id === 'default' ? t('keymap.profileDefault') : name
  }

  const appCommands = KEYMAP_COMMANDS.filter((c) => c.app)
  const scopedCommands = KEYMAP_COMMANDS.filter((c) => !c.app)
  const lines = summaryLines()

  return (
    <>
      <div className={s.sectionNote}>{t('keymap.hint')}</div>

      <div className={s.settingRow}>
        <div className={s.settingRowLabel}>{t('keymap.profileLabel')}</div>
        <div className={s.keyRight}>
          <Select
            label={t('keymap.profileLabel')}
            value={profile?.id ?? 'default'}
            options={listProfiles(keymap).map((p) => ({
              value: p.id,
              label: profileName(p.id, p.name),
            }))}
            onChange={(id) => {
              setProfile(id)
              setSummary(null)
            }}
          />
          <Button aria-label={t('keymap.import')} onClick={() => fileRef.current?.click()}>
            {t('keymap.import')}
          </Button>
          <Button aria-label={t('keymap.export')} onClick={onExport}>
            {t('keymap.export')}
          </Button>
          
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
        </div>
      </div>
      <div className={s.settingRowNote}>{t('keymap.profileNote')}</div>
      {lines.map((line, i) => (
        <div className={s.settingRowNote} key={i} role="status">
          {line}
        </div>
      ))}

      <h4 className={s.sectionTitle}>{t('keymap.sectionApp')}</h4>
      {appCommands.map(row)}

      <h4 className={s.sectionTitle}>{t('keymap.sectionScoped')}</h4>
      <div className={s.sectionNote}>{t('keymap.scopedNote2')}</div>
      {scopedCommands.map(row)}

      <div className={s.sectionNote}>{t('keymap.structuralNote')}</div>
    </>
  )
}
