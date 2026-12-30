import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useT } from '../../i18n'
import type { TFn } from '../../i18n'
import { resolveIcon } from '../../components/icons'
import {
  buildProviderGroups,
  ensureVisibleCatalogs,
  recheckInstalledModels,
  modelMutation,
  selectKey,
  useCatalogRecord,
  useCurrentModelSelection,
  useModelsSource,
  useProviderOptions,
  useProviderPrefs,
  useTakenOverModel,
  useThinkingSaving,
  useThinkingState,
} from '../../data/models-source'
import type { ModelOption, ProviderGroup } from '../../data/models-source'
import { useAsyncPending } from '../../data/kernel'
import type { ThinkingRung } from '../../providers/store'
import { useComposerStoreOf } from '../store'
import { useComposerSessionId } from '../session-context'
import { FocusScope } from '../../focus/FocusScope'
import { ButtonBase } from '../../ui/ButtonBase'
import { ProviderGlyph } from '../../providers/components/ProviderGlyph'
import s from './Composer.module.css'

const CheckIcon = resolveIcon('Check')

function rawEffort(rung: ThinkingRung): string {
  return rung
}

function capabilityNotes(m: ModelOption, t: TFn): { text: string; positive: boolean }[] {
  const caps = m.capabilities
  if (!caps) return []
  if (caps.imageOutput === true) return [{ text: t('composer.modelImageGen'), positive: true }]
  if (caps.embedding === true) return [{ text: t('composer.modelEmbedding'), positive: true }]
  const notes: { text: string; positive: boolean }[] = []
  if (caps.vision === false) notes.push({ text: t('composer.modelNoVision'), positive: false })
  if (caps.tools === false) notes.push({ text: t('composer.modelNoTools'), positive: false })
  if (caps.fileInput === false) notes.push({ text: t('composer.modelNoFile'), positive: false })
  return notes
}

function effortRungs(thinking: {
  supported: boolean
  toggleable: boolean
  levels: readonly ThinkingRung[]
}): ThinkingRung[] {
  if (!thinking.supported) return []
  return [
    ...(thinking.toggleable ? (['off'] as ThinkingRung[]) : []),
    ...(thinking.levels.length === 0 ? (['on'] as ThinkingRung[]) : thinking.levels),
  ]
}

export function ModelPickerMenu() {
  const t = useT()
  const sessionId = useComposerSessionId()
  const choose = useComposerStoreOf(sessionId, (st) => st.chooseModel)
  const closeDrawer = useComposerStoreOf(sessionId, (st) => st.closeDrawer)
  const providers = useProviderOptions(sessionId)
  const prefs = useProviderPrefs(sessionId)
  const catalogIds = useMemo(() => providers.map((p) => p.id), [providers])
  const catalog = useCatalogRecord(catalogIds, sessionId)
  const current = useCurrentModelSelection(sessionId)
  const takenOver = useTakenOverModel(sessionId)
  const switching = useAsyncPending(modelMutation, selectKey(sessionId))
  const thinking = useThinkingState(current)
  const setThinking = useModelsSource((st) => st.setThinking)
  const savingThinking = useThinkingSaving(current, sessionId)

  useEffect(() => {
    void recheckInstalledModels()
  }, [])
  useEffect(() => {
    void ensureVisibleCatalogs(current)
  }, [current])

  const groups = useMemo<ProviderGroup[]>(
    () =>
      buildProviderGroups(providers, prefs, catalog, current)
        .map((g) => ({ ...g, models: g.models.filter((m) => m.kind !== 'agent') }))
        .filter((g) => g.models.length > 0),
    [providers, prefs, catalog, current],
  )

  const familyOf = useMemo(() => {
    const map = new Map<string, string>()
    for (const p of providers) map.set(p.id, p.family?.id ?? p.id)
    return map
  }, [providers])

  const currentGroup = groups.find((g) => g.id === current?.provider) ?? groups[0]
  const [browsing, setBrowsing] = useState<string | null>(null)
  const [sub, setSub] = useState<'effort' | 'providers' | null>(null)
  const [subPos, setSubPos] = useState<{ left: number; top: number } | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const subRef = useRef<HTMLDivElement>(null)
  const effortRowRef = useRef<HTMLButtonElement>(null)
  const providersRowRef = useRef<HTMLButtonElement>(null)
  const currentRowRef = useRef<HTMLButtonElement>(null)
  const firstRowRef = useRef<HTMLButtonElement>(null)

  const activeGroup = (browsing && groups.find((g) => g.id === browsing)) || currentGroup
  const rungs = effortRungs(thinking)
  const effortValue: ThinkingRung | null = thinking.supported
    ? thinking.on
      ? thinking.level ?? 'on'
      : 'off'
    : null

  const placeSub = useCallback(() => {
    if (!sub) return
    const menu = panelRef.current?.parentElement
    const pop = subRef.current
    const anchor = sub === 'effort' ? effortRowRef.current : providersRowRef.current
    if (!menu || !pop || !anchor) return
    const margin = 8
    const gap = 8
    const menuRect = menu.getBoundingClientRect()
    const rowRect = anchor.getBoundingClientRect()
    const pw = pop.offsetWidth
    const ph = pop.offsetHeight
    const maxLeft = window.innerWidth - pw - margin
    let left = menuRect.right + gap
    if (left > maxLeft) left = menuRect.left - gap - pw
    if (left < margin) left = Math.max(margin, maxLeft)
    let top = rowRect.top
    const maxTop = window.innerHeight - ph - margin
    if (top > maxTop) top = maxTop
    if (top < margin) top = margin
    setSubPos({ left: Math.round(left), top: Math.round(top) })
  }, [sub])

  useLayoutEffect(() => {
    setSubPos(null)
    placeSub()
  }, [sub, activeGroup?.id, rungs.length, placeSub])

  useEffect(() => {
    if (!sub) return
    window.addEventListener('resize', placeSub)
    window.addEventListener('scroll', placeSub, true)
    return () => {
      window.removeEventListener('resize', placeSub)
      window.removeEventListener('scroll', placeSub, true)
    }
  }, [sub, placeSub])

  if (!currentGroup || !activeGroup) {
    return <div className={s.modelEmpty}>{t('composer.noModels')}</div>
  }

  const viewingOther = activeGroup.id !== current?.provider
  const effortDisabled = viewingOther || !thinking.supported || savingThinking

  const pickProvider = (group: ProviderGroup) => {
    if (switching) return
    setBrowsing(group.id === currentGroup.id ? null : group.id)
    setSub(null)
  }

  return (
    <FocusScope
      scope="drawer"
      activateOnMount
      restingTarget={() => currentRowRef.current ?? firstRowRef.current ?? panelRef.current}
    >
      {({ scopeProps }) => (
        <div {...scopeProps} className={s.modelMenu} data-testid="model-picker-menu" data-model-picker="">
          <div ref={panelRef} className={s.modelPanel}>
            {takenOver?.model && (
              <div className={s.modelTakenOver} role="note" data-testid="model-taken-over">
                {takenOver.model.picked === null
                  ? t('composer.modelTakenOver', { by: takenOver.model.by })
                  : t('composer.modelTakenOverPicked', { by: takenOver.model.by, picked: takenOver.model.picked })}
              </div>
            )}
            {takenOver?.thinking && (
              <div className={s.modelTakenOver} role="note" data-testid="effort-taken-over">
                {t('composer.effortTakenOver', { by: takenOver.thinking.by })}
              </div>
            )}
            <div className={s.modelList}>
              {activeGroup.models.map((m, rowIndex) => {
                const isCurrent =
                  activeGroup.id === current?.provider && m.model === current?.model
                const notes = capabilityNotes(m, t)
                return (
                  <ButtonBase
                    key={m.model}
                    ref={(el) => {
                      if (isCurrent) currentRowRef.current = el
                      if (rowIndex === 0) firstRowRef.current = el
                    }}
                    className={
                      isCurrent ? `${s.modelRow} ${s.modelRowCurrent}` : s.modelRow
                    }
                    data-testid={`model-row-${m.model}`}
                    data-current={isCurrent ? 'true' : undefined}
                    disabled={switching}
                    onClick={() => choose(sessionId || null, activeGroup.id, m.model)}
                  >
                    <span className={s.modelRowMark}>
                      {isCurrent && <CheckIcon className={s.modelRowCheck} strokeWidth={2.2} aria-hidden="true" />}
                    </span>
                    <span className={s.modelRowName} title={m.model}>{m.model}</span>
                    <span className={s.modelRowNotes}>
                      {notes.map((n) => (
                        <span
                          key={n.text}
                          className={n.positive ? `${s.modelNote} ${s.modelNotePos}` : `${s.modelNote} ${s.modelNoteNeg}`}
                        >
                          {n.text}
                        </span>
                      ))}
                    </span>
                  </ButtonBase>
                )
              })}
            </div>
            <div className={s.modelSep} />
            <ButtonBase
              ref={effortRowRef}
              className={s.modelActionRow}
              data-testid="model-effort-row"
              disabled={effortDisabled}
              aria-expanded={sub === 'effort'}
              onClick={() => setSub((prev) => (prev === 'effort' ? null : 'effort'))}
            >
              <span className={s.modelActionLabel}>{t('composer.effort')}</span>
              <span className={s.modelActionValue}>
                {effortValue ? rawEffort(effortValue) : t('composer.thinkNone')}
              </span>
            </ButtonBase>
            <div className={s.modelSep} />
            <ButtonBase
              ref={providersRowRef}
              className={s.modelActionRow}
              data-testid="model-more-providers"
              aria-expanded={sub === 'providers'}
              onClick={() => setSub((prev) => (prev === 'providers' ? null : 'providers'))}
            >
              <span className={s.modelActionLabel}>{t('composer.moreProviders')}</span>
            </ButtonBase>
          </div>
          {sub === 'effort' && (
            <div
              ref={subRef}
              className={s.modelSubPanel}
              data-testid="effort-pop"
              style={{
                left: subPos?.left ?? 0,
                top: subPos?.top ?? 0,
                visibility: subPos ? undefined : 'hidden',
              }}
            >
              {rungs.map((rung) => (
                <ButtonBase
                  key={rung}
                  className={
                    rung === effortValue ? `${s.modelLevelRow} ${s.modelLevelCurrent}` : s.modelLevelRow
                  }
                  data-testid={`effort-rung-${rung}`}
                  disabled={savingThinking}
                  aria-pressed={rung === effortValue}
                  onClick={() => {
                    if (!current) return
                    void setThinking(current, rung, sessionId)
                    closeDrawer()
                  }}
                >
                  <span className={s.modelLevelName}>{rawEffort(rung)}</span>
                </ButtonBase>
              ))}
            </div>
          )}
          {sub === 'providers' && (
            <div
              ref={subRef}
              className={`${s.modelSubPanel} ${s.modelSubPanelWide}`}
              data-testid="providers-pop"
              style={{
                left: subPos?.left ?? 0,
                top: subPos?.top ?? 0,
                visibility: subPos ? undefined : 'hidden',
              }}
            >
              <div className={s.modelSubTitle}>{t('composer.moreProviders')}</div>
              {groups.map((g) => (
                <ButtonBase
                  key={g.id}
                  className={
                    g.id === activeGroup.id
                      ? `${s.modelProviderRow} ${s.modelProviderCurrent}`
                      : s.modelProviderRow
                  }
                  data-testid={`provider-option-${g.id}`}
                  disabled={switching}
                  onClick={() => pickProvider(g)}
                >
                  <ProviderGlyph
                    familyId={familyOf.get(g.id) ?? g.id}
                    label={g.provider}
                    size="xs"
                  />
                  <span className={s.modelProviderName}>{g.provider}</span>
                  <span className={s.modelProviderMeta}>{g.models.length}</span>
                </ButtonBase>
              ))}
            </div>
          )}
        </div>
      )}
    </FocusScope>
  )
}
