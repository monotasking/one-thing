import { useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useStore } from 'zustand'
import { PermissionPill } from '../composer/components/PermissionPill'
import { NEW_AUTOMATION_KEY } from '../data/automations-backend'
import { automationsBackend } from '../data/automations-source'
import { useAsyncPending } from '../data/kernel'
import { useModelsSource } from '../data/models-source'
import { useDraftPermissionMode } from '../data/next/permission-mode-next'
import { sessionSidebar, type SessionSidebarBackend } from '../data/sessions-sidebar'
import { newSessionDirOf } from '../expose/sidebar-model'
import { useSessionSidebarUi } from '../expose/sidebar-store'
import { useExposeStore } from '../expose/store'
import { FocusScope } from '../focus/FocusScope'
import { activateScopeAfterCommit } from '../focus/after-commit'
import { useT, type MessageKey } from '../i18n'
import { AsyncButton } from '../ui/AsyncButton'
import { Item, ItemActions, ItemContent, ItemGroup, ItemTitle } from '../ui/Item'
import { useCurrentSpaceId } from '../workspace/current'
import { cronOf } from './automation-plan'
import { readSentence, sentenceReady, useNewAutomation, EMPTY_SENTENCE } from './automation-draft'
import { planText } from './automation-words'
import { FolderButton, recentFolders } from './FolderButton'
import { ModelButton } from './ModelButton'
import { SentenceField } from './SentenceField'
import { WhenButton } from './WhenButton'
import s from './NewAutomation.module.css'

const EXAMPLES: readonly MessageKey[] = ['automation.example1', 'automation.example2', 'automation.example3']

function useStartingFolder(backend: SessionSidebarBackend | undefined): string | null {
  const mode = useSessionSidebarUi((state) => state.mode)
  const lastCoding = useSessionSidebarUi((state) => state.lastOpen.coding)
  if (!backend || mode === 'chat') return null
  const { cards } = backend.store.getState()
  return newSessionDirOf(lastCoding ? cards.get(lastCoding) : undefined, recentFolders(backend))
}

export function NewAutomation({ owner }: { owner: string }) {
  const sidebar = sessionSidebar()
  return sidebar ? <NewAutomationBody owner={owner} sidebar={sidebar} /> : null
}

function NewAutomationBody({ owner, sidebar }: { owner: string; sidebar: SessionSidebarBackend }) {
  const t = useT()
  const spaceId = useCurrentSpaceId()
  const root = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const [choosing, setChoosing] = useState(false)
  const text = useNewAutomation((state) => state.text)
  const picked = useNewAutomation((state) => state.picked)
  const chosenFolder = useNewAutomation((state) => state.workdir)
  const { setText, setPlan, setWorkdir } = useNewAutomation.getState()
  useStore(sidebar.store, (state) => state.dirs)
  const startingFolder = useStartingFolder(sidebar)
  const workdir = chosenFolder === undefined ? startingFolder : chosenFolder
  const reading = readSentence({ text, picked })
  const backend = automationsBackend()
  const pending = useAsyncPending(backend?.create, NEW_AUTOMATION_KEY)

  const submit = async () => {
    if (pending || !backend || reading.what === '') return
    if (!reading.plan || !sentenceReady(reading)) {
      setChoosing(true)
      return
    }
    const { direct } = useDraftPermissionMode.getState()
    const view = await backend.create.run({
      spaceId,
      text: reading.what,
      cron: cronOf(reading.plan),
      ...(workdir === null ? {} : { workdir }),
      ...(direct === null ? {} : { settings: { yolo: direct } }),
    })
    if (!view) return
    useNewAutomation.getState().clear()
    void useModelsSource.getState().applyPendingModel(view.sessionId)
    sidebar.refreshDirs()
    useExposeStore.getState().enterSession(view.sessionId)
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    void submit()
  }

  return (
    <FocusScope scope="composer" owner={owner} rootRef={root} activateOnMount restingTarget={() => field.current}>
      {({ scopeProps }) => (
        <div {...scopeProps} className={s.page} data-testid="new-automation">
          <div className={s.column}>
            <div className={s.box} data-focus-ring="text">
              <SentenceField ref={field} value={text} phrase={reading.phrase} disabled={pending} onChange={setText} onKeyDown={onKeyDown} />
              <div className={s.bar}>
                <WhenButton plan={reading.plan} open={choosing} disabled={pending} onOpenChange={setChoosing} onChange={setPlan} />
                <FolderButton workdir={workdir} disabled={pending} onChange={setWorkdir} />
                <AsyncButton
                  variant="primary"
                  className={s.create}
                  action={backend?.create}
                  pendingKey={NEW_AUTOMATION_KEY}
                  pendingLabel={t('automation.creating')}
                  disabled={reading.what === ''}
                  data-testid="automation-create"
                  onClick={() => void submit()}
                >
                  {t('automation.create')}
                </AsyncButton>
              </div>
            </div>
            <div className={s.session}>
              <ModelButton />
              <PermissionPill sessionId="" />
            </div>
            {text === '' && (
              <ItemGroup className={s.examples} aria-label={t('automation.examples')} data-testid="automation-examples">
                {EXAMPLES.map((key) => {
                  const example = readSentence({ ...EMPTY_SENTENCE, text: t(key) })
                  return (
                    <Item
                      key={key}
                      size="sm"
                      label={t(key)}
                      onClick={() => {
                        setText(t(key))
                        activateScopeAfterCommit('composer', { owner })
                      }}
                    >
                      <ItemContent>
                        <ItemTitle className={s.example}>{example.what}</ItemTitle>
                      </ItemContent>
                      <ItemActions className={s.exampleWhen}>{example.plan ? planText(example.plan, t) : null}</ItemActions>
                    </Item>
                  )
                })}
              </ItemGroup>
            )}
          </div>
        </div>
      )}
    </FocusScope>
  )
}
