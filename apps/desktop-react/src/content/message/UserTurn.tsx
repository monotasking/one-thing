import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ColumnsApart, Pencil } from '../../components/icons'
import { selectEngineBusy, useChatSourceOf } from '../../data/chat-source'
import { useAsyncPending } from '../../data/kernel'
import {
  buildProviderGroups,
  ensureVisibleCatalogs,
  recheckInstalledModels,
  useCatalogRecord,
  useCurrentModelSelection,
  useProviderOptions,
  useProviderPrefs,
} from '../../data/models-source'
import { RepeatTurnButton } from '../../automation/RepeatTurnButton'
import { compareTurn, editTurn, turnActionKey } from '../../data/turn-actions'
import { useT } from '../../i18n'
import { AsyncButton } from '../../ui/AsyncButton'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { IconButton } from '../../ui/IconButton'
import { useInlineEdit } from '../../ui/inline-edit'
import { Popover } from '../../ui/Popover'
import { TextArea } from '../../ui/TextArea'
import chrome from './MessageChrome.module.css'
import u from './UserTurn.module.css'


export function UserTurnActions({
  sessionId,
  messageId,
  canEdit,
  canCompare,
  canRepeat,
  text,
  onEdit,
}: {
  sessionId: string
  messageId: string
  canEdit: boolean
  canCompare: boolean
  canRepeat: boolean
  text: string
  onEdit: () => void
}) {
  const t = useT()
  const busy = useChatSourceOf(sessionId, selectEngineBusy)
  const [picking, setPicking] = useState(false)
  const [repeating, setRepeating] = useState(false)
  const compareRef = useRef<HTMLButtonElement>(null)
  return (
    <div
      className={`${chrome.actions} ${u.actions}`}
      data-open={picking || repeating || undefined}
      role="group"
      aria-label={t('chat.userActions')}
      data-testid="chat-user-actions"
    >
      
      {canEdit && (
        <IconButton size="xs" look="ink" icon={Pencil} label={t('chat.edit')} data-testid="chat-action-edit" disabled={busy} onClick={onEdit} />
      )}
      {canCompare && (
        <IconButton
          ref={compareRef}
          size="xs"
          look="ink"
          icon={ColumnsApart}
          label={t('chat.compare')}
          data-testid="chat-action-compare"
          aria-expanded={picking}
          aria-haspopup="dialog"
          disabled={busy}
          onClick={() => setPicking((open) => !open)}
        />
      )}
      {canRepeat && <RepeatTurnButton sessionId={sessionId} text={text} open={repeating} onOpenChange={setRepeating} />}
      {picking && (
        <Popover
          x={0}
          y={0}
          anchor={() => compareRef.current?.getBoundingClientRect() ?? null}
          anchorPlace="below-end"
          owner={compareRef}
          label={t('chat.compare')}
          testId="chat-compare-picker"
          onClose={() => setPicking(false)}
        >
          <ComparePicker sessionId={sessionId} messageId={messageId} onDone={() => setPicking(false)} />
        </Popover>
      )}
    </div>
  )
}

const EDIT_ROWS_MIN = 2
const EDIT_ROWS_MAX = 12

export function TurnEditor({
  sessionId,
  messageId,
  initial,
  onClose,
}: {
  sessionId: string
  messageId: string
  initial: string
  onClose: () => void
}) {
  const t = useT()
  const id = useId()
  const [draft, setDraft] = useState(initial)
  const editMessage = useChatSourceOf(sessionId, (state) => state.editMessage)
  const key = turnActionKey(sessionId, messageId)
  const pending = useAsyncPending(editTurn, key)
  const submit = () => {
    if (!editMessage || !draft.trim() || pending) return
    void editTurn.run({ sessionId, messageId, run: () => editMessage(messageId, draft) }).then((sent) => {
      if (sent) onClose()
    })
  }
  const gestures = useInlineEdit({ controlId: id, onCommit: submit, onCancel: () => pending || onClose(), multiline: true, selectOnFocus: false })
  const rows = Math.min(EDIT_ROWS_MAX, Math.max(EDIT_ROWS_MIN, draft.split('\n').length))
  return (
    <div className={u.editor} data-testid="chat-edit-box">
      <TextArea
        id={id}
        className={u.editorField}
        aria-label={t('chat.edit.field')}
        value={draft}
        onValueChange={setDraft}
        rows={rows}
        disabled={pending}
        {...gestures}
      />
      <div className={u.editorBar}>
        <Button disabled={pending} onClick={onClose} data-testid="chat-edit-cancel">
          {t('common.cancel')}
        </Button>
        <AsyncButton
          action={editTurn}
          pendingKey={key}
          pendingLabel={t('chat.edit.sending')}
          variant="primary"
          disabled={!draft.trim() || !editMessage}
          onClick={submit}
          data-testid="chat-edit-send"
        >
          {t('chat.edit.send')}
        </AsyncButton>
      </div>
    </div>
  )
}

const pickKey = (providerId: string, modelId: string) => `${providerId}\u0000${modelId}`

function ComparePicker({ sessionId, messageId, onDone }: { sessionId: string; messageId: string; onDone: () => void }) {
  const t = useT()
  const providers = useProviderOptions(sessionId)
  const prefs = useProviderPrefs(sessionId)
  const catalogIds = useMemo(() => providers.map((provider) => provider.id), [providers])
  const catalog = useCatalogRecord(catalogIds, sessionId)
  const current = useCurrentModelSelection(sessionId)
  useEffect(() => {
    void recheckInstalledModels()
  }, [])
  useEffect(() => {
    void ensureVisibleCatalogs(current)
  }, [current])
  const groups = useMemo(() => buildProviderGroups(providers, prefs, catalog, current), [providers, prefs, catalog, current])
  const [picked, setPicked] = useState<readonly string[]>(() => (current?.provider && current.model ? [pickKey(current.provider, current.model)] : []))
  const compareModels = useChatSourceOf(sessionId, (state) => state.compareModels)
  const key = turnActionKey(sessionId, messageId)
  const pending = useAsyncPending(compareTurn, key)
  const models = useMemo(
    () => groups.flatMap((group) => group.models.filter((model) => picked.includes(pickKey(group.id, model.model))).map((model) => ({ providerId: group.id, modelId: model.model }))),
    [groups, picked],
  )
  const toggle = (id: string, on: boolean) => setPicked((prev) => (on ? [...prev.filter((one) => one !== id), id] : prev.filter((one) => one !== id)))
  const start = () => {
    if (!compareModels || models.length < 2 || pending) return
    void compareTurn.run({ sessionId, messageId, run: () => compareModels(messageId, models) }).then((started) => {
      if (started) onDone()
    })
  }
  return (
    <div className={u.picker}>
      <div className={u.pickTitle}>{t('chat.compare')}</div>
      {groups.length === 0 ? (
        <div className={u.pickEmpty}>{t('chat.compare.noModels')}</div>
      ) : (
        <div className={u.pickList} data-testid="chat-compare-models">
          {groups.map((group) => (
            <div key={group.id} className={u.pickGroup}>
              <div className={u.pickGroupName}>{group.provider || group.id}</div>
              {group.models.map((model) => {
                const id = pickKey(group.id, model.model)
                return (
                  <label key={id} className={u.pickRow} data-compare-model={`${group.id}/${model.model}`}>
                    <Checkbox checked={picked.includes(id)} disabled={pending} onChange={(on) => toggle(id, on)} />
                    <span className={u.pickName}>{model.model}</span>
                  </label>
                )
              })}
            </div>
          ))}
        </div>
      )}
      <div className={u.pickBar}>
        <span className={u.pickReading}>{models.length < 2 ? t('chat.compare.atLeastTwo') : t('chat.compare.selected', { n: models.length })}</span>
        <AsyncButton
          action={compareTurn}
          pendingKey={key}
          pendingLabel={t('chat.compare.starting')}
          variant="primary"
          disabled={models.length < 2 || !compareModels}
          onClick={start}
          data-testid="chat-compare-start"
        >
          {t('chat.compare.start')}
        </AsyncButton>
      </div>
    </div>
  )
}
