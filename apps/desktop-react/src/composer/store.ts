import { useStore } from 'zustand'
import { createStore, type StoreApi } from 'zustand/vanilla'
import { useModelsSource } from '../data/models-source'
import { composerSink } from './sink'
import { t } from '../i18n'
import type { ResolvedSegment } from '../references/segment'
import { configureDraftRevoke, resetComposerDrafts } from './drafts'
import * as T from './transitions'
import { pickDrawer, stripDrawer } from './types'
import type { ReferenceTrigger } from '../references/kind'
import type {
  AskSpec,
  Attachment,
  ComposerState,
  DrawerKind,
  StatusSpec,
} from './types'


const initialState: ComposerState = {
  drawerKind: null,
  pickQuery: '',
  pickIndex: 0,
  modelQuery: '',
  mode: 'write',
  askSpec: null,
  askSubmitting: false,
  askError: null,
  askAnswers: [],
  askIdx: 0,
  attachments: [],
  attOpen: false,
  status: null,
}

let seq = 0
const nextId = (prefix: string) => `${prefix}-${(seq += 1)}`

function objectUrl(file: File): string | undefined {
  if (!file.type.startsWith('image/')) return undefined
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return undefined
  return URL.createObjectURL(file)
}

function revoke(atts: readonly Attachment[]): void {
  if (typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') return
  for (const a of atts) if (a.url) URL.revokeObjectURL(a.url)
}

configureDraftRevoke(revoke)

export type ModelPick = (provider: string, model: string) => void

export interface ComposerStore extends ComposerState {
  showPick: (trigger: ReferenceTrigger, query: string) => void
  setPickIndex: (i: number) => void
  modelPick: ModelPick | null
  toggleModelDrawer: () => void
  pickModelFor: (pick: ModelPick) => void
  setModelQuery: (q: string) => void
  chooseModel: (sessionId: string | null, provider: string, model: string, opts?: { keepOpen?: boolean }) => void
  toggleStripDrawer: (id: string) => void
  closeDrawer: () => void

  beginStatus: (spec: StatusSpec) => void
  tickStatus: () => void
  endStatus: () => void

  addFiles: (files: readonly File[]) => void
  removeAttachment: (id: string) => void
  setAttOpen: (open: boolean) => void

  openAsk: (spec: AskSpec) => void
  closeAsk: (interactionId: string) => void
  answerAsk: (optIndex: number) => void
  setAskCustom: (text: string) => void
  moveAsk: (delta: number) => void
  submitAsk: (lines: { tag: string; answer: string }[]) => void
  rejectAsk: () => void

  send: (text: string, toSession?: string, segments?: readonly ResolvedSegment[]) => boolean
}

export type ComposerStoreApi = StoreApi<ComposerStore>

function createComposerStore(sessionId: string): ComposerStoreApi {
  return createStore<ComposerStore>()((set, get) => ({
    ...initialState,

    showPick: (trigger, query) =>
      set({ drawerKind: pickDrawer(trigger), pickQuery: query, pickIndex: 0 }),
    setPickIndex: (i) => set({ pickIndex: i }),

    modelPick: null,
    toggleModelDrawer: () =>
      set((s) =>
        s.drawerKind === 'model'
          ? { drawerKind: null as DrawerKind, modelPick: null }
          : { drawerKind: 'model' as DrawerKind, modelQuery: '', modelPick: null },
      ),
    pickModelFor: (pick) => set({ drawerKind: 'model', modelQuery: '', modelPick: pick }),
    setModelQuery: (q) => set({ modelQuery: q }),

    chooseModel: (target, provider, model, opts) => {
      const pick = get().modelPick
      if (pick !== null) {
        set({ drawerKind: null, modelPick: null })
        pick(provider, model)
        return
      }
      void useModelsSource.getState().selectModel(target, provider, model)
      void useModelsSource.getState().rememberDefault(provider, model)
      if (!opts?.keepOpen) set({ drawerKind: null })
    },

    toggleStripDrawer: (id) =>
      set((s) => ({ drawerKind: s.drawerKind === stripDrawer(id) ? null : (stripDrawer(id) as DrawerKind) })),
    closeDrawer: () => set({ drawerKind: null }),

    beginStatus: (spec) =>
      set({ status: { ...spec, stepIdx: 0, running: true }, drawerKind: stripDrawer('status') }),

    tickStatus: () =>
      set((s) => {
        const st = s.status
        if (!st || !st.running) return {}
        if (st.stepIdx >= st.steps.length - 1) return { status: { ...st, running: false } }
        return { status: { ...st, stepIdx: st.stepIdx + 1 } }
      }),

    endStatus: () =>
      set((s) => (s.status ? { status: { ...s.status, running: false } } : {})),

    addFiles: (files) =>
      set((s) => ({
        attachments: [
          ...s.attachments,
          ...files.map<Attachment>((f) => ({ id: nextId('att'), name: f.name, url: objectUrl(f), file: f })),
        ],
      })),

    removeAttachment: (id) =>
      set((s) => {
        const gone = s.attachments.filter((a) => a.id === id)
        revoke(gone)
        const rest = s.attachments.filter((a) => a.id !== id)
        return { attachments: rest, attOpen: rest.length > 0 && s.attOpen }
      }),

    setAttOpen: (open) => set({ attOpen: open }),

    openAsk: (spec) =>
      set((s) => ({
        mode: 'ask',
        askSpec: spec,
        askAnswers: spec.interaction && spec.interaction.id === s.askSpec?.interaction?.id
          ? s.askAnswers : T.initAskAnswers(spec),
        askIdx: spec.interaction && spec.interaction.id === s.askSpec?.interaction?.id ? s.askIdx : 0,
        askSubmitting: spec.interaction && spec.interaction.id === s.askSpec?.interaction?.id ? s.askSubmitting : false,
        askError: spec.interaction && spec.interaction.id === s.askSpec?.interaction?.id ? s.askError : null,
        drawerKind: null,
      })),

    closeAsk: (id) => {
      if (get().askSpec?.interaction?.id !== id) return
      set({ mode: 'write', askSpec: null, askAnswers: [], askIdx: 0, askSubmitting: false, askError: null })
    },

    answerAsk: (optIndex) =>
      set((s) =>
        s.askSpec && !s.askSubmitting
          ? { askAnswers: T.toggleAskOption(s.askSpec, s.askAnswers, s.askIdx, optIndex) }
          : {},
      ),

    setAskCustom: (text) =>
      set((s) => s.askSpec && !s.askSubmitting && s.askSpec.questions[s.askIdx]?.allowFreeText !== false
        ? { askAnswers: T.setAskCustomAnswer(s.askAnswers, s.askIdx, text) } : {}),

    moveAsk: (delta) =>
      set((s) => ({
        askIdx: T.moveAskIndex(s.askIdx, delta, s.askSpec?.questions.length ?? 0),
      })),

    submitAsk: async (lines) => {
      const { askSpec, askAnswers, askSubmitting } = get()
      if (askSubmitting) return
      if (askSpec?.interaction) {
        if (!T.askAllAnswered(askSpec, askAnswers)) return
        set({ askSubmitting: true, askError: null })
        try {
          await askSpec.interaction.submit(askAnswers)
          get().closeAsk(askSpec.interaction.id)
        } catch (error) {
          if (get().askSpec?.interaction?.id === askSpec.interaction.id) {
            set({ askSubmitting: false, askError: error instanceof Error ? error.message : t('ask.failed') })
          }
        }
        return
      }
      composerSink().send(
        lines.map((line) => `${line.tag}: ${line.answer}`).join('\n'),
        0,
        sessionId,
      )
      set({ mode: 'write', askSpec: null, askAnswers: [], askIdx: 0 })
    },

    rejectAsk: async () => {
      const { askSpec, askSubmitting } = get()
      if (askSubmitting) return
      if (askSpec?.interaction) {
        set({ askSubmitting: true, askError: null })
        try {
          await askSpec.interaction.decline()
          get().closeAsk(askSpec.interaction.id)
        } catch (error) {
          if (get().askSpec?.interaction?.id === askSpec.interaction.id) {
            set({ askSubmitting: false, askError: error instanceof Error ? error.message : t('ask.failed') })
          }
        }
        return
      }
      composerSink().notice('ask-rejected', sessionId)
      set({ mode: 'write', askSpec: null, askAnswers: [], askIdx: 0 })
    },

    send: (text, toSession, segments) => {
      const body = text.trim()
      const atts = get().attachments
      const files = atts.flatMap((attachment) => attachment.file ? [attachment.file] : [])
      if (!body && files.length === 0) return false
      const handed = files.length > 0
        ? composerSink().send(body, atts.length, toSession ?? sessionId, segments, files)
        : composerSink().send(body, atts.length, toSession ?? sessionId, segments)
      if (!handed) return false
      revoke(atts)
      set({ attachments: [], attOpen: false, drawerKind: null })
      return true
    },
  }))
}

const stores = new Map<string, ComposerStoreApi>()

export function composerStoreFor(sessionId: string): ComposerStoreApi {
  const found = stores.get(sessionId)
  if (found) return found
  const made = createComposerStore(sessionId)
  stores.set(sessionId, made)
  return made
}

export function useComposerStoreOf<T>(
  sessionId: string,
  selector: (state: ComposerStore) => T,
): T {
  return useStore(composerStoreFor(sessionId), selector)
}

export function revokeAllAttachments(sessionId: string): void {
  const store = stores.get(sessionId)
  if (store) revoke(store.getState().attachments)
}

export function disposeComposerStore(sessionId: string): void {
  const store = stores.get(sessionId)
  if (!store) return
  revoke(store.getState().attachments)
  stores.delete(sessionId)
}

export function resetComposerStore(): void {
  for (const store of stores.values()) revoke(store.getState().attachments)
  stores.clear()
  resetComposerDrafts()
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    for (const store of stores.values()) revoke(store.getState().attachments)
    stores.clear()
  })
}
