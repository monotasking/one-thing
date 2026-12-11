import { useEffect, useRef, useState } from 'react'
import type { PetChattinessSetting } from '@shared/ipc/settings'
import { useQuery } from '../../data/kernel'
import {
  adoptPet,
  petCurrentQuery,
  petRosterQuery,
  sayPet,
  useCurrentPetId,
  type PetRosterEntryView,
} from '../../data/pet-source'
import {
  PET_CHATTINESS_LEVELS,
  petChattinessQuery,
  setPetChattinessMutation,
} from '../../data/pet-settings-source'
import { useT } from '../../i18n'
import type { MessageKey } from '../../i18n'
import { findBuiltinPet } from '../../pets/builtin'
import { PetRigView } from '../../pets/rigs/PetRigView'
import { useRoving } from '../../ui/a11y/roving'
import { Button } from '../../ui/Button'
import { ButtonBase } from '../../ui/ButtonBase'
import { Segmented } from '../../ui/Segmented'
import { Section } from './Section'
import shared from './Settings.module.css'
import s from './PetSettings.module.css'

export const PET_PREVIEW_BUSY_MS = 3_000

const LEVEL_LABEL: Record<PetChattinessSetting, MessageKey> = {
  quiet: 'pet.settings.quiet',
  balanced: 'pet.settings.balanced',
  chatty: 'pet.settings.chatty',
}

const LEVEL_HINT: Record<PetChattinessSetting, MessageKey> = {
  quiet: 'pet.settings.quietHint',
  balanced: 'pet.settings.balancedHint',
  chatty: 'pet.settings.chattyHint',
}

export function PetSettings() {
  const t = useT()
  const roster = useQuery(petRosterQuery)
  const currentId = useCurrentPetId()
  const chattiness = useQuery(petChattinessQuery).data

  const [picking, setPicking] = useState<string | null>(null)
  const [failedId, setFailedId] = useState<string | null>(null)
  const [previewBusy, setPreviewBusy] = useState(false)
  const pickSeq = useRef(0)
  const alive = useRef(true)
  const busyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const tilesRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    alive.current = true
    void petRosterQuery.ensure()
    void petCurrentQuery.ensure()
    void petChattinessQuery.ensure()
    return () => {
      alive.current = false
      clearTimeout(busyTimer.current)
    }
  }, [])

  useRoving(tilesRef, { axis: 'horizontal' })

  const pets = roster.data
  if (pets === undefined && roster.error !== undefined) {
    return (
      <p className={s.none} data-testid="pet-settings-none">
        {t('pet.settings.none')}
      </p>
    )
  }

  const selectedId = picking ?? currentId
  const selected = pets?.find((pet) => pet.id === selectedId)

  const clearNotes = () => setFailedId(null)

  const pick = (entry: PetRosterEntryView) => {
    clearNotes()
    if (picking === null && entry.id === currentId) return
    const seq = ++pickSeq.current
    setPicking(entry.id)
    adoptPet(entry.id).then(
      () => {
        if (!alive.current || seq !== pickSeq.current) return
        setPicking(null)
      },
      () => {
        if (!alive.current || seq !== pickSeq.current) return
        setPicking(null)
        setFailedId(entry.id)
      },
    )
  }

  const preview = () => {
    clearNotes()
    if (!selected) return
    sayPet(selected.sample).then(
      (receipt) => {
        if (!alive.current || receipt.said) return
        clearTimeout(busyTimer.current)
        setPreviewBusy(true)
        busyTimer.current = setTimeout(() => {
          if (alive.current) setPreviewBusy(false)
        }, PET_PREVIEW_BUSY_MS)
      },
      () => undefined,
    )
  }

  return (
    <>
      <p className={s.intro}>{t('pet.settings.intro')}</p>

      <Section titleKey="pet.settings.who">
        <div
          ref={tilesRef}
          className={s.tiles}
          role="radiogroup"
          aria-label={t('pet.settings.who')}
          aria-busy={pets === undefined || undefined}
          data-testid="pet-settings-tiles"
        >
          {pets?.map((entry) => {
            const local = findBuiltinPet(entry.id)
            const on = entry.id === selectedId
            return (
              <div key={entry.id} className={s.tileSlot}>
                <ButtonBase
                  role="radio"
                  aria-checked={on}
                  data-roving-item=""
                  className={on ? `${s.tile} ${s.tileOn}` : s.tile}
                  onClick={() => pick(entry)}
                  data-testid={`pet-tile-${entry.id}`}
                >
                  <span className={s.tileArt} aria-hidden="true">
                    <PetRigView rig={entry.rig} pose="sitting" mouth="closed" />
                  </span>
                  <span className={s.tileText}>
                    <span className={s.tileName}>{local ? t(local.name) : entry.name}</span>
                    {local ? <span className={s.tileBlurb}>{t(local.blurb)}</span> : null}
                  </span>
                </ButtonBase>
                {failedId === entry.id ? (
                  <span className={s.tileError} role="status" data-testid={`pet-tile-error-${entry.id}`}>
                    {t('pet.settings.adoptFailed')}
                  </span>
                ) : null}
              </div>
            )
          })}
        </div>
      </Section>

      <Section titleKey="pet.settings.chattiness">
        <div className={s.levels} data-testid="pet-settings-levels">
          {chattiness === undefined ? null : (
            <>
              <Segmented
                label={t('pet.settings.chattiness')}
                options={PET_CHATTINESS_LEVELS.map((level) => ({ value: level, label: t(LEVEL_LABEL[level]) }))}
                value={chattiness}
                onChange={(level) => {
                  clearNotes()
                  void setPetChattinessMutation.run(level)
                }}
              />
              <span className={shared.settingRowHint} data-testid="pet-settings-level-hint">
                {t(LEVEL_HINT[chattiness])}
              </span>
            </>
          )}
        </div>
        <div className={s.preview}>
          <Button onClick={preview} disabled={!selected} data-testid="pet-settings-preview">
            {t('pet.settings.preview')}
          </Button>
          {previewBusy ? (
            <span className={s.previewNote} role="status" data-testid="pet-settings-preview-busy">
              {t('pet.settings.previewBusy')}
            </span>
          ) : null}
        </div>
      </Section>
    </>
  )
}
