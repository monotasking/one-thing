import { useCallback, useRef } from 'react'
import type { RefObject } from 'react'
import { t as translate } from '../i18n'
import {
  builtinCommands,
  executeCommand,
  findCommand,
  mergeCommands,
  parseDraftCommand,
  useCommandsSource,
} from '../data/commands-source'
import type { CommandEntry } from '../data/commands-source'
import { promoteSessionSeat } from '../content/session-open'
import { focusTree } from '../focus/registry'
import { notify } from '../services/notify'
import { ASK_DEMO_SPEC, DEV_COMMANDS } from './data'
import { composerSink } from './sink'
import { composerStoreFor } from './store'
import { dropComposerDraft } from './drafts'
import type { ComposerInputHandle } from './components/ComposerInput'
import type { ResolvedSegment } from '../references/segment'
import type { AskSpec } from './types'

export interface ComposerSendDeps {
  allCommands: readonly CommandEntry[]
  sessionId: string
  inputRef: RefObject<ComposerInputHandle | null>
  openAsk: (spec: AskSpec) => void
  closeDrawer: () => void
  send: (text: string, toSession?: string, segments?: readonly ResolvedSegment[]) => boolean
}

function backToComposer(): void {
  focusTree.activateScope('composer')
}

export function useComposerSend({
  allCommands,
  sessionId,
  inputRef,
  openAsk,
  closeDrawer,
  send,
}: ComposerSendDeps): (text: string, segments?: readonly ResolvedSegment[]) => void {
  const ensurePluginCommands = useCommandsSource((st) => st.ensurePluginCommands)

  const starting = useRef(false)

  const running = useRef(false)

  const runCommand = useCallback(
    async (text: string): Promise<boolean> => {
      const parsed = parseDraftCommand(text)
      if (!parsed) return false

      let entry: CommandEntry | undefined = findCommand(allCommands, parsed.token)
      if (!entry) {
        await ensurePluginCommands()
        entry = findCommand(
          mergeCommands({
            builtin: builtinCommands(),
            plugin: useCommandsSource.getState().pluginCommands,
            dev: DEV_COMMANDS,
          }),
          parsed.token,
        )
      }
      if (!entry) return false

      if (entry.action === 'ask-demo') {
        inputRef.current?.clear()
        openAsk(ASK_DEMO_SPEC)
        return true
      }

      const outcome = await executeCommand(entry, parsed.args, {
        sessionId,
        startSession: () => composerSink().startSession(),
      })

      if (outcome.kind === 'sendAsText') return false

      if (outcome.kind === 'failed') {
        if (outcome.error) {
          notify({
            level: 'warn',
            source: 'composer.command',
            title: translate('command.failed', { name: entry.name }),
            body: outcome.error,
            detail: outcome.error,
          })
        }
        return true
      }

      inputRef.current?.clear()
      closeDrawer()
      notify({
        level: 'success',
        source: 'composer.command',
        title: outcome.message || translate('command.done', { name: entry.name }),
        body: entry.name,
      })
      return true
    },
    [allCommands, ensurePluginCommands, sessionId, inputRef, openAsk, closeDrawer],
  )

  const sendPlain = useCallback(
    (text: string, segments?: readonly ResolvedSegment[]) => {
      if (send(text, undefined, segments)) {
        promoteSessionSeat(sessionId)
        inputRef.current?.clear()
        backToComposer()
        return
      }
      const hasFiles = composerStoreFor(sessionId).getState().attachments.some((attachment) => attachment.file)
      if ((!text.trim() && !hasFiles) || starting.current) {
        backToComposer()
        return
      }
      starting.current = true
      void (async () => {
        try {
          const created = await composerSink().startSession()
          if (created && send(text, created, segments)) {
            /*
             * 兑现发出去的那一份稿要顺手丢掉:建会话那一拍(bind)输入面板换到
             * 真 id 时把框里的话原样存了一份到保留键上(carryDraft:false 只是
             * 不搬过去,不是丢掉),不清的话下次新建空白页它连字带附件整个复活 ——
             * 真机:连发几轮,每轮框里都带着前几轮已发出的话。
             * 只在真的发出去了才丢;没发出去草稿留着,人可以接着改。
             */
            dropComposerDraft(sessionId)
            promoteSessionSeat(created)
            inputRef.current?.clear()
          }
        } finally {
          starting.current = false
          backToComposer()
        }
      })()
    },
    [send, inputRef, sessionId],
  )

  return useCallback(
    (text: string, segments?: readonly ResolvedSegment[]) => {
      if (parseDraftCommand(text)) {
        if (running.current) return
        running.current = true
        void (async () => {
          try {
            if (await runCommand(text)) return
            sendPlain(text, segments)
          } finally {
            running.current = false
            backToComposer()
          }
        })()
        return
      }
      sendPlain(text, segments)
    },
    [runCommand, sendPlain],
  )
}
