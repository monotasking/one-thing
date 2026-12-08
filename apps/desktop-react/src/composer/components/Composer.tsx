import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ClipboardEvent, DragEvent } from 'react'
import { useT } from '../../i18n'
import { ChevronDown, resolveIcon } from '../../components/icons'
import { DEV_COMMANDS } from '../data'
import { mergeCommands, useBuiltinCommands, useCommandsSource } from '../../data/commands-source'
import { useMeterSource } from '../../data/meter-source'
import { sessionContextBackend } from '../../data/session-context'
import { openSessionContext } from '../../content/session-context/session-context-drawer'
import { useAcpSessionState } from '../../data/acp-session-state-source'
import { choiceNameOf, claimsOfState } from '../agent-claims'
import { useSkillsSource } from '../../data/skills-source'
import { mentionsWaitForComposition } from '../../data/file-mentions-source'
import {
  ensureCatalog,
  modelMutation,
  selectKey,
  useCurrentModelSelection,
  useThinkingState,
} from '../../data/models-source'
import { useAsyncPending } from '../../data/kernel'
import { useExposeStore } from '../../expose/store'
import { useBindWorkdir } from '../../content/files/bind-workdir'
import { baseNameOf } from '../../data/files-source'
import { composerSink, useComposerBusy } from '../sink'
import { readComposerDraft, saveComposerDraft, saveComposerDraftText } from '../drafts'
import type { ComposerDraft } from '../drafts'
import { composerStoreFor, revokeAllAttachments, useComposerStoreOf } from '../store'
import { ComposerSessionContext } from '../session-context'
import { configureComposerReferenceSink } from '../references'
import { isTypingTarget, thinkingLabel, thinkingRungOf } from '../transitions'
import { useComposerSend } from '../useComposerSend'
import { transferFiles } from '../transfer-files'
import { useEscStop } from '../useEscStop'
import { usePickDrawer } from '../usePickDrawer'
import { FocusScope } from '../../focus/FocusScope'
import { ButtonBase } from '../../ui/ButtonBase'
import { useFloatDismiss } from '../../ui/float'
import { IconButton } from '../../ui/IconButton'
import { Tooltip } from '../../ui/Tooltip'
import { AskForm } from './AskForm'
import { bindComposerInteractions } from '../../data/composer-interactions'
import { interactionPort } from '../../data/interaction-port'
import { AttachmentStack } from './AttachmentStack'
import { ComposerInput } from './ComposerInput'
import type { ComposerInputHandle } from './ComposerInput'
import { DrawerModelPicker } from './DrawerModelPicker'
import { DrawerPickList } from './DrawerPickList'
import { ContextRing, MeterCard, MeterPop } from './MeterCard'
import { PermissionPill } from './PermissionPill'
import { StripBar } from './StripBar'
import { findComposerStrip, useComposerStripBars } from '../strips'
import { isStripDrawer } from '../types'
import s from './Composer.module.css'

const PaperclipIcon = resolveIcon('Paperclip')
const FolderIcon = resolveIcon('Folder')
const SendIcon = resolveIcon('ArrowUp')
const StopIcon = resolveIcon('Square')

export interface ComposerProps {
  sessionId: string
  owner: string
}

function ComposerBody({ sessionId, owner }: ComposerProps) {
  const t = useT()
  useEffect(() => {
    if (!sessionId) return
    let disposed = false
    let disconnect: (() => void) | undefined
    void interactionPort().then(port => {
      if (!disposed) disconnect = bindComposerInteractions(sessionId, composerStoreFor(sessionId), port)
    }).catch(() => { })
    return () => { disposed = true; disconnect?.() }
  }, [sessionId])
  const drawerKind = useComposerStoreOf(sessionId, (st) => st.drawerKind)
  const mode = useComposerStoreOf(sessionId, (st) => st.mode)
  const askSpec = useComposerStoreOf(sessionId, (st) => st.askSpec)
  const closeDrawer = useComposerStoreOf(sessionId, (st) => st.closeDrawer)
  const toggleModelDrawer = useComposerStoreOf(sessionId, (st) => st.toggleModelDrawer)
  const toggleStripDrawer = useComposerStoreOf(sessionId, (st) => st.toggleStripDrawer)
  const stripBars = useComposerStripBars(sessionId)
  const openStrip = isStripDrawer(drawerKind) ? findComposerStrip(drawerKind.id) : undefined
  const addFiles = useComposerStoreOf(sessionId, (st) => st.addFiles)
  const openAsk = useComposerStoreOf(sessionId, (st) => st.openAsk)
  const moveAsk = useComposerStoreOf(sessionId, (st) => st.moveAsk)
  const rejectAsk = useComposerStoreOf(sessionId, (st) => st.rejectAsk)
  const send = useComposerStoreOf(sessionId, (st) => st.send)
  const busy = useComposerBusy(sessionId)
  const workdir = useBindWorkdir(sessionId)

  const selection = useCurrentModelSelection(sessionId)
  const switchingModel = useAsyncPending(modelMutation, selectKey(sessionId))
  const thinking = useThinkingState(selection)
  const thinkingRung = thinkingRungOf(thinking)
  const agentState = useAcpSessionState(sessionId)
  const agentClaims = useMemo(() => claimsOfState(agentState), [agentState])
  const pillName = agentClaims?.model ? choiceNameOf(agentClaims.model) : selection?.model
  const pillLevel = agentClaims
    ? agentClaims.thought
      ? choiceNameOf(agentClaims.thought)
      : null
    : thinkingRung
      ? thinkingLabel(t, thinkingRung, thinking.levelLabels)
      : null
  const agentMode = agentClaims?.mode ?? null
  const openMeter = useMeterSource((st) => st.open)
  const closeMeter = useMeterSource((st) => st.close)
  const refreshMeter = useMeterSource((st) => st.refresh)

  useEffect(() => {
    void openMeter(sessionId || null)
    return () => closeMeter(sessionId || null)
  }, [sessionId, openMeter, closeMeter])

  useEffect(() => {
    if (selection?.provider) void ensureCatalog(selection.provider)
  }, [selection?.provider])

  const panelRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<ComposerInputHandle | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [meterOpen, setMeterOpen] = useState(false)
  const [meterPinned, setMeterPinned] = useState(false)
  const ringRef = useRef<HTMLButtonElement>(null)
  const canShowDetails = sessionId !== '' && sessionContextBackend().context !== undefined
  useEffect(() => setMeterPinned(false), [sessionId])

  const builtinCommands = useBuiltinCommands()
  const pluginCommands = useCommandsSource((st) => st.pluginCommands)
  const skillCommands = useSkillsSource((st) => st.commands)
  const allCommands = useMemo(
    () =>
      mergeCommands({
        builtin: builtinCommands,
        skill: skillCommands,
        plugin: pluginCommands,
        dev: DEV_COMMANDS,
      }),
    [builtinCommands, skillCommands, pluginCommands],
  )

  const pick = usePickDrawer({ sessionId, inputRef, drawerKind, openAsk, closeDrawer })

  const doSend = useComposerSend({ allCommands, sessionId, inputRef, openAsk, closeDrawer, send })

  const escStop = useEscStop(busy, () => composerSink().abort(sessionId))

  const onEscape = useCallback(() => {
    if (mode === 'ask') {
      rejectAsk()
      return true
    }
    if (composerStoreFor(sessionId).getState().drawerKind) {
      closeDrawer()
      return true
    }
    return escStop.tryStop()
  }, [mode, sessionId, rejectAsk, closeDrawer, escStop])

  const askFreeRef = useRef<HTMLSpanElement>(null)
  const askPanelRef = useRef<HTMLDivElement>(null)
  const restingTarget = useCallback(
    () => (mode === 'ask'
      ? askFreeRef.current ?? askPanelRef.current?.querySelector<HTMLButtonElement>('[data-ask-option]:not(:disabled)') ?? null
      : inputRef.current?.element() ?? null),
    [mode],
  )

  const composerCommands = useMemo(
    () => ({
      'content.new': () => {
        void useExposeStore.getState().newSessionInCurrentProject()
      },
    }),
    [],
  )

  useFloatDismiss(panelRef, closeDrawer, drawerKind === 'model', { outside: 'capture' })

  const shown = useRef<string | null>(null)
  const snapshotDraft = useCallback((at: string): ComposerDraft => {
    const live = composerStoreFor(at).getState()
    return {
      html: inputRef.current?.html() ?? '',
      attachments: live.attachments,
      attOpen: live.attOpen,
    }
  }, [])
  useLayoutEffect(() => {
    const prev = shown.current
    if (prev === sessionId) return
    if (prev !== null) saveComposerDraft(prev, snapshotDraft(prev))
    const next = readComposerDraft(sessionId)
    inputRef.current?.restore(next.html)
    composerStoreFor(sessionId).setState({ attachments: [...next.attachments], attOpen: next.attOpen })
    shown.current = sessionId
  }, [sessionId, snapshotDraft])
  useLayoutEffect(
    () => () => {
      const at = shown.current
      if (at === null) return
      saveComposerDraft(at, snapshotDraft(at))
      composerStoreFor(at).setState({ attachments: [], attOpen: false })
    },
    [snapshotDraft],
  )

  useEffect(() => () => revokeAllAttachments(sessionId), [sessionId])

  useEffect(
    () =>
      configureComposerReferenceSink(sessionId, (reference) => {
        inputRef.current?.appendReference(reference.kindId, reference.ref)
      }),
    [sessionId],
  )

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragging(false)
    const list = transferFiles(e.dataTransfer)
    if (list.length) {
      e.stopPropagation()
      addFiles(list)
    }
  }

  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    if (mode !== 'write' || e.defaultPrevented) return
    const files = transferFiles(e.clipboardData)
    if (!files.length) return
    e.preventDefault()
    e.stopPropagation()
    addFiles(files)
  }

  return (
    <ComposerSessionContext.Provider value={sessionId}>
    <FocusScope
      scope="composer"
      owner={owner}
      rootRef={panelRef}
      restingTarget={restingTarget}
      onEscape={onEscape}
      commands={composerCommands}
    >
      {({ scopeProps }) => (
    <div className={s.wrap}>
      <div className={s.anchor}>
        <MeterCard open={meterOpen && !meterPinned} />
        {meterPinned && (
          <MeterPop
            ringRef={ringRef}
            onClose={() => setMeterPinned(false)}
            onDetails={() => {
              setMeterPinned(false)
              openSessionContext(sessionId)
            }}
          />
        )}
        <AttachmentStack />

        
        {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions --
          * 规则拦的是「给死元素装交互却不给焦点」——这块面的焦点在里面那些真控件上
          * (输入框 / 药丸 / 发送键),这里挂的是**容器级手势**的委托,
          * 与 `search/components/SearchPanel` 那一处同判例。 */}
        <div
          {...scopeProps}
          className={dragging ? `${s.panel} ${s.dragging}` : s.panel}
          data-focus-ring="text"
          data-testid="composer-panel"
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          onPaste={onPaste}
          onKeyDown={(e) => {
            if (mode !== 'ask') return
            if (e.target instanceof Element && isTypingTarget(e.target)) return
            if (e.key === 'ArrowLeft') {
              e.preventDefault()
              moveAsk(-1)
            }
            if (e.key === 'ArrowRight') {
              e.preventDefault()
              moveAsk(1)
            }
          }}
        >
          
          <div
            className={[s.drawer, drawerKind ? s.drawerOpen : '', pick.picking ? s.drawerFixed : '']
              .filter(Boolean)
              .join(' ')}
            data-testid="composer-drawer"
          >
            <div className={s.drawerBody}>
              {pick.picking && (
                <DrawerPickList
                  view={pick.view}
                  index={pick.index}
                  rowRef={pick.rowRef}
                  onPick={pick.applyPick}
                />
              )}
              {drawerKind === 'model' && <DrawerModelPicker />}
              {openStrip && <openStrip.Drawer sessionId={sessionId} />}
            </div>
          </div>

          
          <div className={s.rest} data-composer-rest="">
          {stripBars.map(({ strip, bar }) => bar && (
            <StripBar
              key={strip.id}
              bar={bar}
              open={openStrip === strip}
              onToggle={() => toggleStripDrawer(strip.id)}
            />
          ))}

          <div className={s.bodyRow}>
            <div className={mode === 'write' ? s.mode : `${s.mode} ${s.modeOff}`}>
              <div className={s.writeRow}>
                <ComposerInput
                  apiRef={inputRef}
                  placeholder={t(escStop.armed ? 'composer.escStopHint' : 'composer.placeholder')}
                  picking={pick.picking}
                  onToken={pick.onToken}
                  quietWhileComposing={mentionsWaitForComposition()}
                  onMove={(delta) => pick.move(delta)}
                  onPick={() => pick.applyPick(pick.index)}
                  onEscape={closeDrawer}
                  onSend={doSend}
                  onDraftChange={() => saveComposerDraftText(sessionId, inputRef.current?.html() ?? '')}
                />

                <input
                  ref={fileRef}
                  type="file"
                  multiple
                  className={s.hiddenFile}
                  tabIndex={-1}
                  onChange={(e) => {
                    addFiles(Array.from(e.target.files ?? []))
                    e.target.value = ''
                  }}
                />

                
                <div className={s.toolRow}>
                  <div className={s.toolsLeft}>
                    
                    <IconButton
                      icon={PaperclipIcon}
                      className={s.toolBtn}
                      label={t('composer.attach')}
                      onClick={() => fileRef.current?.click()}
                    />

                    
                    {sessionId && workdir.cwd && (
                      <Tooltip content={t('composer.workdir', { path: workdir.cwd })}>
                        
                        <ButtonBase
                          className={s.dirChip}
                          aria-label={t('composer.workdir', { path: workdir.cwd })}
                          aria-busy={workdir.pending}
                          disabled={workdir.pending}
                          data-testid="composer-workdir"
                          onClick={workdir.pick}
                        >
                          <FolderIcon className={s.dirChipIcon} strokeWidth={1.75} aria-hidden="true" />
                          <span className={s.dirChipLabel}>{baseNameOf(workdir.cwd) || workdir.cwd}</span>
                        </ButtonBase>
                      </Tooltip>
                    )}
                    
                    {sessionId && !workdir.cwd && workdir.canPick && (
                      <IconButton
                        icon={FolderIcon}
                        className={s.toolBtn}
                        label={t('composer.workdirUnset')}
                        aria-busy={workdir.pending}
                        disabled={workdir.pending}
                        testId="composer-workdir"
                        onClick={workdir.pick}
                      />
                    )}

                    
                    
                    <ButtonBase
                      className={s.modelPill}
                      aria-label={
                        selection
                          ? pillLevel
                            ? t('composer.modelWithThinking', { name: pillName ?? '', level: pillLevel })
                            : t('composer.model', { name: pillName ?? '' })
                          : t('composer.modelUnset')
                      }
                      aria-expanded={drawerKind === 'model'}
                      aria-busy={switchingModel}
                      onClick={toggleModelDrawer}
                      data-testid="composer-model-pill"
                    >
                      
                      <span className={s.modelPillLabel}>
                        {selection ? pillName : t('composer.modelUnset')}
                      </span>
                      
                      {pillLevel && <span className={s.modelPillLevel}>{pillLevel}</span>}
                      <ChevronDown className={s.pillChev} strokeWidth={2} aria-hidden="true" />
                    </ButtonBase>

                    
                    <PermissionPill sessionId={sessionId} />

                    
                    {agentMode && (
                      <Tooltip
                        content={t(agentMode.settable ? 'composer.agentModeTip' : 'composer.agentModeReadonlyTip', {
                          name: agentMode.name,
                        })}
                      >
                        <ButtonBase
                          className={s.modePill}
                          aria-label={t('composer.agentMode', { name: agentMode.name })}
                          aria-expanded={drawerKind === 'model'}
                          data-mode-settable={agentMode.settable ? 'true' : 'false'}
                          data-testid="composer-mode-pill"
                          onClick={toggleModelDrawer}
                        >
                          <span className={s.modelPillLabel}>{agentMode.name}</span>
                        </ButtonBase>
                      </Tooltip>
                    )}
                  </div>

                  <div className={s.toolsRight}>
                    
                    <ContextRing
                      onEnter={() => {
                        setMeterOpen(true)
                        void refreshMeter(sessionId)
                      }}
                      onLeave={() => setMeterOpen(false)}
                      onPress={canShowDetails ? () => setMeterPinned((pinned) => !pinned) : undefined}
                      pressed={meterPinned}
                      ringRef={ringRef}
                    />

                    
                    <ButtonBase
                      className={s.sendBtn}
                      data-focus-ring-tone="on-accent"
                      aria-label={busy ? t('composer.stop') : t('composer.send')}
                      data-testid="composer-send"
                      data-mode={busy ? 'stop' : 'send'}
                      onClick={() => {
                        if (busy) {
                          composerSink().abort(sessionId)
                          return
                        }
                        const segments = inputRef.current?.segments() ?? []
                        doSend(inputRef.current?.text() ?? '', segments)
                      }}
                    >
                      {busy ? (
                        <StopIcon
                          className={s.sendIcon}
                          strokeWidth={2.4}
                          fill="currentColor"
                          aria-hidden="true"
                        />
                      ) : (
                        <SendIcon className={s.sendIcon} strokeWidth={2.4} aria-hidden="true" />
                      )}
                    </ButtonBase>
                  </div>
                </div>
              </div>
            </div>

            
            <div ref={askPanelRef} className={mode === 'ask' ? s.mode : `${s.mode} ${s.modeOff}`}>
              {askSpec && <AskForm spec={askSpec} freeRef={askFreeRef} />}
            </div>
          </div>
          </div>
        </div>
      </div>
    </div>
      )}
    </FocusScope>
    </ComposerSessionContext.Provider>
  )
}

export const Composer = memo(ComposerBody)
Composer.displayName = 'Composer'
