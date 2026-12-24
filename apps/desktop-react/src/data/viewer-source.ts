import { create } from 'zustand'
import { baseNameOf, classifyFileFailure, filesBackend } from './files-source'
import { createMutation } from './kernel/mutation'
import type { Mutation } from './kernel/mutation'
import { VIEWER_CHUNK_BYTES, isSvgPath, resolveViewerSpec, specOf, specOfPath } from './viewer-kinds'
import type { ViewerFile } from './viewer-kinds'

export type { ViewerFile } from './viewer-kinds'



export type EditableViewerFile = Extract<ViewerFile, { kind: 'code' | 'markdown' }>

export function acceptsTyping(file: ViewerFile | null): file is EditableViewerFile {
  return isEditableFile(file) && !file.truncated
}

export function isEditableFile(file: ViewerFile | null): file is EditableViewerFile {
  return file?.kind === 'code' || file?.kind === 'markdown'
}


export interface ViewerView {
  wrap: boolean
  showSource: boolean
  zoomMode: 'fit' | 'actual'
  scale: number
  currentLine: number
  caretLine?: number
  keymap: string
  vimMode: 'normal' | 'insert'
}


export interface ViewerEdit {
  editing: boolean
  draft: string | null
  error?: string
  savedAt?: number
  conflict: boolean
}

export function isDirty(file: ViewerFile | null, edit: ViewerEdit): boolean {
  if (!isEditableFile(file) || edit.draft === null) return false
  return edit.draft !== file.content
}

export function textOnScreen(file: EditableViewerFile, edit: ViewerEdit): string {
  return edit.draft ?? file.content
}

export type SaveOutcome =
  | { ok: true }
  | { ok: false; reason: 'conflict' | 'failed' | 'not-editable'; error?: string }

export interface ViewerInstance {
  file: ViewerFile | null
  pending: string | null
  view: ViewerView
  edit: ViewerEdit
}

export interface ViewerPrefs {
  wrap: boolean
  keymap: string
}

export interface ViewerSourceState {
  instances: Record<string, ViewerInstance>
  scrolls: Record<string, number>
  prefs: ViewerPrefs

  openFile(path: string): Promise<void>
  ensureFile(path: string): Promise<void>
  reload(path: string): Promise<void>
  loadMore(path: string): Promise<void>
  dispose(path: string): void

  setView(path: string, patch: Partial<ViewerView>): void
  setScrollTop(path: string, top: number): void
  startEditing(path: string): void
  setDraft(path: string, text: string): void
  save(path: string): Promise<SaveOutcome>

  reset(): void
}

const EMPTY_VIEW: ViewerView = {
  wrap: false,
  showSource: false,
  zoomMode: 'fit',
  scale: 1,
  currentLine: 0,
  keymap: 'default',
  vimMode: 'normal',
}

const EMPTY_EDIT: ViewerEdit = {
  editing: false,
  draft: null,
  error: undefined,
  savedAt: undefined,
  conflict: false,
}

export const EMPTY_VIEWER_INSTANCE: ViewerInstance = Object.freeze({
  file: null,
  pending: null,
  view: EMPTY_VIEW,
  edit: EMPTY_EDIT,
})

function freshInstance(prefs: ViewerPrefs): ViewerInstance {
  return {
    file: null,
    pending: null,
    view: { ...EMPTY_VIEW, wrap: prefs.wrap, keymap: prefs.keymap },
    edit: { ...EMPTY_EDIT },
  }
}


export const viewerSaveKey = (path: string): string => `save:${path}`

export interface ViewerSaveInput {
  path: string
  draft: string
  mtimeMs: number | undefined
  outcome: { conflict: boolean; error?: string }
}

export interface ViewerSaveDone {
  mtimeMs: number | undefined
}

class ViewerSaveError extends Error {
  readonly detail: string | undefined
  readonly conflict: boolean

  constructor(detail: string | undefined, conflict: boolean) {
    super(detail ?? 'save failed')
    this.name = 'ViewerSaveError'
    this.detail = detail
    this.conflict = conflict
  }
}

export const viewerSaveMutation: Mutation<ViewerSaveInput, ViewerSaveDone> = createMutation<
  ViewerSaveInput,
  ViewerSaveDone
>('viewer.save', {
  key: (input) => viewerSaveKey(input.path),
  run: async (input) => {
    const backend = filesBackend()
    if (!backend.save) throw new ViewerSaveError(undefined, false)
    const response = await backend.save(input.path, input.draft, input.mtimeMs)
    if (!response.ok) throw new ViewerSaveError(response.error, response.conflict)
    return { mtimeMs: response.mtimeMs }
  },
  settle: (result, input) => {
    const now = useViewerSource.getState().instances[input.path]
    if (!now) return
    useViewerSource.setState((st) => {
      const live = st.instances[input.path]
      if (!live) return st
      return {
        instances: {
          ...st.instances,
          [input.path]: {
            ...live,
            file:
              live.file && isEditableFile(live.file)
                ? { ...live.file, content: input.draft, mtimeMs: result.mtimeMs ?? live.file.mtimeMs }
                : live.file,
            edit: {
              ...live.edit,
              draft: live.edit.draft === input.draft ? null : live.edit.draft,
              error: undefined,
              conflict: false,
              savedAt: Date.now(),
            },
          },
        },
      }
    })
  },
  onError: (error, input) => {
    const failure = error instanceof ViewerSaveError ? error : undefined
    input.outcome.conflict = failure?.conflict ?? false
    input.outcome.error = failure ? failure.detail : error.message
    if (!useViewerSource.getState().instances[input.path]) return
    useViewerSource.setState((st) => {
      const live = st.instances[input.path]
      if (!live) return st
      return {
        instances: {
          ...st.instances,
          [input.path]: {
            ...live,
            edit: { ...live.edit, conflict: input.outcome.conflict, error: input.outcome.error },
          },
        },
      }
    })
  },
})

export const useViewerSource = create<ViewerSourceState>()((set, get) => {
  const tokens = new Map<string, number>()
  const bump = (path: string): number => {
    const next = (tokens.get(path) ?? 0) + 1
    tokens.set(path, next)
    return next
  }

  const revs = new Map<string, number>()

  function releaseBlob(file: ViewerFile | null): void {
    if ((file?.kind === 'image' || file?.kind === 'media') && file.src.startsWith('blob:') && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(file.src)
    }
  }

  function patch(path: string, fn: (live: ViewerInstance) => ViewerInstance): void {
    set((st) => {
      const live = st.instances[path]
      if (!live) return st
      const next = fn(live)
      if (next === live) return st
      return { instances: { ...st.instances, [path]: next } }
    })
  }

  async function read(path: string, want: number): Promise<ViewerFile> {
    const name = baseNameOf(path)
    const response = await filesBackend().readText(path, want)
    if (!response.ok) {
      return specOf('error').build({
        path,
        name,
        content: '',
        size: 0,
        want,
        failure: classifyFileFailure(response.error),
        error: response.error,
      })
    }
    const { content, size } = response
    const file = resolveViewerSpec({ path, size, isBinary: response.isBinary, content }).build({
      path,
      name,
      content,
      size,
      want,
      rev: revs.get(path),
      mtimeMs: response.mtimeMs,
    })
    return withBackendSource(file)
  }

  async function runBackendSource(path: string, direct: ViewerFile, keepView: boolean): Promise<void> {
    const mine = bump(path)
    patch(path, (live) => ({ ...live, pending: path }))
    const file = await withBackendSource(direct)
    if (tokens.get(path) !== mine) return
    releaseBlob(get().instances[path]?.file ?? null)
    patch(path, (live) => ({ ...live, file, pending: null }))
    if (!keepView) set((st) => ({ scrolls: { ...st.scrolls, [path]: 0 } }))
  }

  async function run(path: string, want: number, keepEdit: boolean): Promise<void> {
    const mine = bump(path)
    patch(path, (live) => ({ ...live, pending: path }))
    const next = await read(path, want)
    if (tokens.get(path) !== mine) return
    patch(path, (live) => ({
      ...live,
      file: next,
      pending: null,
      edit: keepEdit && isDirty(live.file, live.edit) ? live.edit : { ...EMPTY_EDIT, editing: live.file === null && live.edit.editing },
    }))
    if (!keepEdit) set((st) => ({ scrolls: { ...st.scrolls, [path]: 0 } }))
  }

  return {
    instances: {},
    scrolls: {},
    prefs: { wrap: EMPTY_VIEW.wrap, keymap: EMPTY_VIEW.keymap },

    openFile: async (path) => {
      if (!path) return
      const { instances, prefs } = get()
      const live = instances[path]
      if (live && live.file !== null && live.pending === null) return
      if (!live) {
        set((st) => ({
          instances: { ...st.instances, [path]: freshInstance(st.prefs) },
          scrolls: { ...st.scrolls, [path]: 0 },
        }))
      }
      const direct = directFileOf(path, revs.get(path))
      if (direct && needsBackendSource(direct)) {
        await runBackendSource(path, direct, false)
        return
      }
      if (direct) {
        bump(path)
        set((st) => ({
          instances: {
            ...st.instances,
            [path]: { ...freshInstance(prefs), file: direct },
          },
          scrolls: { ...st.scrolls, [path]: 0 },
        }))
        return
      }
      await run(path, VIEWER_CHUNK_BYTES, false)
    },

    ensureFile: async (path) => {
      if (!path) return
      const live = get().instances[path]
      if (live && (live.file !== null || live.pending !== null)) return
      await get().openFile(path)
    },

    reload: async (path) => {
      const live = get().instances[path]
      if (!live?.file) return
      const nextRev = (revs.get(path) ?? 0) + 1
      const direct = directFileOf(path, nextRev)
      if (direct) {
        revs.set(path, nextRev)
        if (needsBackendSource(direct)) {
          await runBackendSource(path, direct, true)
          return
        }
        bump(path)
        patch(path, (now) => ({ ...now, file: direct, pending: null }))
        return
      }
      revs.set(path, nextRev)
      const want = 'loaded' in live.file ? live.file.loaded : VIEWER_CHUNK_BYTES
      await run(path, want, true)
    },

    loadMore: async (path) => {
      const file = get().instances[path]?.file
      if (!file || !('loaded' in file) || !file.truncated) return
      await run(path, file.loaded + VIEWER_CHUNK_BYTES, true)
    },

    dispose: (path) => {
      releaseBlob(get().instances[path]?.file ?? null)
      bump(path)
      tokens.delete(path)
      revs.delete(path)
      set((st) => {
        if (!(path in st.instances) && !(path in st.scrolls)) return st
        const instances = { ...st.instances }
        const scrolls = { ...st.scrolls }
        delete instances[path]
        delete scrolls[path]
        return { instances, scrolls }
      })
    },

    setView: (path, patchView) => {
      patch(path, (live) => ({ ...live, view: { ...live.view, ...patchView } }))
      if (patchView.wrap === undefined && patchView.keymap === undefined) return
      set((st) => ({
        prefs: {
          wrap: patchView.wrap ?? st.prefs.wrap,
          keymap: patchView.keymap ?? st.prefs.keymap,
        },
      }))
    },

    setScrollTop: (path, top) => set((st) => ({ scrolls: { ...st.scrolls, [path]: top } })),

    startEditing: (path) =>
      set((st) => {
        const live = st.instances[path] ?? freshInstance(st.prefs)
        const next = { ...live, view: { ...live.view, showSource: true }, edit: { ...live.edit, editing: true } }
        return { instances: { ...st.instances, [path]: next } }
      }),

    setDraft: (path, text) =>
      patch(path, (live) => ({ ...live, edit: { ...live.edit, editing: true, draft: text, savedAt: undefined } })),

    save: async (path) => {
      const live = get().instances[path]
      const file = live?.file ?? null
      if (!live || !acceptsTyping(file) || live.edit.draft === null) {
        return { ok: false, reason: 'not-editable' }
      }
      patch(path, (now) => ({ ...now, edit: { ...now.edit, error: undefined, conflict: false } }))
      const outcome: ViewerSaveInput['outcome'] = { conflict: false }
      const done = await viewerSaveMutation.run({
        path: file.path,
        draft: live.edit.draft,
        mtimeMs: file.mtimeMs,
        outcome,
      })
      if (done) return { ok: true }
      return { ok: false, reason: outcome.conflict ? 'conflict' : 'failed', error: outcome.error }
    },

    reset: () => {
      tokens.clear()
      revs.clear()
      set({
        instances: {},
        scrolls: {},
        prefs: { wrap: EMPTY_VIEW.wrap, keymap: EMPTY_VIEW.keymap },
      })
    },
  }
})

export function useViewerInstance(path: string): ViewerInstance {
  return useViewerSource((st) => st.instances[path] ?? EMPTY_VIEWER_INSTANCE)
}

export function hasViewerInstance(path: string): boolean {
  return useViewerSource.getState().instances[path] !== undefined
}

function needsBackendSource(file: ViewerFile): boolean {
  const backend = filesBackend()
  return (file.kind === 'image' && backend.pictureSource !== undefined)
    || (file.kind === 'media' && backend.mediaSource !== undefined)
}

async function withBackendSource(file: ViewerFile): Promise<ViewerFile> {
  if (!needsBackendSource(file)) return file
  const backend = filesBackend()
  try {
    const src = file.kind === 'image'
      ? (backend.pictureSource ? await backend.pictureSource(file.path) : null)
      : (backend.mediaSource ? await backend.mediaSource(file.path) : null)
    return src === null || (file.kind !== 'image' && file.kind !== 'media') ? file : { ...file, src }
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error)
    return specOf('error').build({
      path: file.path,
      name: file.name,
      content: '',
      size: 0,
      want: 0,
      failure: classifyFileFailure(text),
      error: text,
    })
  }
}

function directFileOf(path: string, rev?: number): ViewerFile | null {
  const spec = specOfPath(path)
  if (!spec.direct) return null
  if (spec.kind === 'image' && isSvgPath(path)) return null
  return spec.build({ path, name: baseNameOf(path), content: '', size: 0, want: 0, rev })
}
