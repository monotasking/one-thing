import type { ReferenceTrigger } from '../references/kind'


export interface PickDrawerKind {
  readonly kind: 'pick'
  readonly trigger: ReferenceTrigger
}

export interface StripDrawerKind {
  readonly kind: 'strip'
  readonly id: string
}

export type DrawerKind = PickDrawerKind | StripDrawerKind | 'model' | null

const PICK_DRAWERS = new Map<ReferenceTrigger, PickDrawerKind>()

export function pickDrawer(trigger: ReferenceTrigger): PickDrawerKind {
  let now = PICK_DRAWERS.get(trigger)
  if (!now) {
    now = { kind: 'pick', trigger }
    PICK_DRAWERS.set(trigger, now)
  }
  return now
}

const STRIP_DRAWERS = new Map<string, StripDrawerKind>()

export function stripDrawer(id: string): StripDrawerKind {
  let now = STRIP_DRAWERS.get(id)
  if (!now) {
    now = { kind: 'strip', id }
    STRIP_DRAWERS.set(id, now)
  }
  return now
}

export function isStripDrawer(drawer: DrawerKind): drawer is StripDrawerKind {
  return typeof drawer === 'object' && drawer !== null && drawer.kind === 'strip'
}

export function isPickDrawer(drawer: DrawerKind): drawer is PickDrawerKind {
  return typeof drawer === 'object' && drawer !== null && drawer.kind === 'pick'
}

export type ComposerMode = 'write' | 'ask'

export interface AskOption {
  l: string
  d: string
}

export interface AskQuestion {
  allowFreeText?: boolean
  link?: { url: string; host: string }
  tag: string
  q: string
  multi: boolean
  opts: AskOption[]
}

export interface AskSpec {
  questions: AskQuestion[]
  interaction?: {
    id: string
    submit: (answers: readonly AskAnswer[]) => Promise<void>
    decline: () => Promise<void>
  }
}

export type AskAnswer = string | number[] | null

export interface Attachment {
  id: string
  name: string
  url?: string
  file?: File
}

export interface CommandSpec {
  name: string
  desc: string
}


export interface StatusStep {
  label: string
  detail: string
}

export interface StatusSpec {
  name: string
  prompt: string
  steps: StatusStep[]
}

export interface StatusState extends StatusSpec {
  stepIdx: number
  running: boolean
}


export interface ComposerState {
  drawerKind: DrawerKind
  pickQuery: string
  pickIndex: number
  modelQuery: string
  mode: ComposerMode
  askSpec: AskSpec | null
  askAnswers: AskAnswer[]
  askIdx: number
  askSubmitting: boolean
  askError: string | null
  attachments: Attachment[]
  attOpen: boolean
  status: StatusState | null
}


export interface AttCardLayout {
  id: string
  hidden: boolean
  left: number
  rotate: number
  zIndex: number
}

export interface AttStackLayout {
  cards: AttCardLayout[]
  rowWidth: number
  stackWidth: number | null
}
