import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Columns2, Pencil } from '../../components/icons'
import { selectEngineBusy, useChatSourceOf } from '../../data/chat-source'
import { useAsyncPending } from '../../data/kernel'
import {
  buildProviderGroups,
  ensureVisibleCatalogs,
  useCatalogRecord,
  useCurrentModelSelection,
  useProviderOptions,
  useProviderPrefs,
} from '../../data/models-source'
import { compareTurn, editTurn, turnActionKey } from '../../data/turn-actions'
import { useT } from '../../i18n'
import { AsyncButton } from '../../ui/AsyncButton'
import { Button } from '../../ui/Button'
import { ButtonBase } from '../../ui/ButtonBase'
import { Checkbox } from '../../ui/Checkbox'
import { useInlineEdit } from '../../ui/inline-edit'
import { Popover } from '../../ui/Popover'
import { TextArea } from '../../ui/TextArea'
import chrome from './MessageChrome.module.css'
import u from './UserTurn.module.css'

/**
 * **一轮起头那句话上的两件事**(10-26,新后端):改了再发、换几个模型对比。数据与写都在那条会话的机器上
 * (`ChatSourceState.editMessage` / `compareModels`,交不出那一口就不画那颗钮);这里是三件画法:
 *
 *  · `UserTurnActions` —— 气泡下那一排幽灵动作(与回答下的「复制 / 重试」同一张皮:悬停或焦点进来才浮现、零位移);
 *  · `TurnEditor` —— 点「编辑」后气泡原地换成的编辑框:`↵` 发送、`⇧↵` 换行、`Esc` 取消,发出去就是一条新分支;
 *  · `ComparePicker` —— 点「对比模型」开出的浮层:勾几个模型(至少两个),开始。
 *
 * ── ① 生命周期 ──
 *  · 动作行:跟着那条用户消息那一行走,一条落了账、起了一轮的话才有(`turnStart`)。无订阅以外的副作用。
 *  · 编辑框:点「编辑」挂载、取消 / 发出去卸载(编辑态是那一行自己的 `useState`);挂载那一下光标落在末尾(`ui/inline-edit`)。
 *    发出去之后屏幕换到新分支,原来那一行本来就不在屏上了。
 *  · 选模型浮层:点钮挂载(`ui/Popover`,点外 / Esc 关),开始成功后关;挂载时把这几家的目录问上一次(与模型抽屉同一口)。
 * ── ② UI 生命状态 ──
 *  · 编辑框:有字 / 空(发送钮灰);发送中(整框灰、钮上说「发送中」)。失败由机器说一句,框留着、字还在。
 *  · 选模型:列出与模型抽屉同一张表(这个会话所在空间里开着的那几家、各家勾过的型号);一个都没有说「没有可选的模型」;
 *    目录还没到的照样列名字。超量:表在浮层里有最大高度、自己滚。开始中钮上说「开始中」。
 * ── ③ UI 交互状态 ──
 *  · 动作钮 rest / hover / focus / disabled(这条分支在跑时灰:先停止再说);浮层开着时那一排常亮。
 *  · 勾选框归 `ui/Checkbox`;开始钮少于两个时灰、旁边一句读数说还差什么。
 */

export function UserTurnActions({
  sessionId,
  messageId,
  canEdit,
  canCompare,
  onEdit,
}: {
  sessionId: string
  messageId: string
  canEdit: boolean
  canCompare: boolean
  onEdit: () => void
}) {
  const t = useT()
  const busy = useChatSourceOf(sessionId, selectEngineBusy)
  const [picking, setPicking] = useState(false)
  const compareRef = useRef<HTMLButtonElement>(null)
  return (
    <div
      className={`${chrome.actions} ${u.actions}`}
      data-open={picking || undefined}
      role="group"
      aria-label={t('chat.userActions')}
      data-testid="chat-user-actions"
    >
      {/* 三类判的第三类:幽灵动作(与回答下那一排同一张皮,判词在 MessageActions.tsx)。 */}
      {canEdit && (
        <ButtonBase className={`${chrome.ghost} ${u.ghostInk}`} data-testid="chat-action-edit" disabled={busy} onClick={onEdit}>
          <Pencil className={chrome.ghostIcon} strokeWidth={1.9} aria-hidden="true" />
          {t('chat.edit')}
        </ButtonBase>
      )}
      {canCompare && (
        <ButtonBase
          ref={compareRef}
          className={`${chrome.ghost} ${u.ghostInk}`}
          data-testid="chat-action-compare"
          aria-expanded={picking}
          aria-haspopup="dialog"
          disabled={busy}
          onClick={() => setPicking((open) => !open)}
        >
          <Columns2 className={chrome.ghostIcon} strokeWidth={1.9} aria-hidden="true" />
          {t('chat.compare')}
        </ButtonBase>
      )}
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
