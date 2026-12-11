import { useEffect, useSyncExternalStore } from 'react'
import type { ResourceOutcomeView, ResourceReadView } from '@shared/ipc/resources'
import type { PetRigSource, PetUtterance } from '../pets/types'
import { createQuery } from './kernel'
import { ResourcePortSlot, type ResourceEventFact, type ResourcePort } from './resource-port'


export const PET_SCHEME_PREFIX = 'pet:'
export const PET_CURRENT_REF = 'pet:current'

export interface PetUtteranceView {
  id: string
  petId: string
  mode: 'speak' | 'mutter'
  text: string
  about?: { scheme: string; event: string }
  at: number
  duck: boolean
  voice?: boolean
}

export interface PetCurrentView {
  pet: { id: string; name: string; rig: PetRigSource }
  speaking: boolean
  speakingUntil?: number
  utterances: PetUtteranceView[]
}

export interface PetUtteranceArrival {
  id: string
  utterance: PetUtterance
  receivedAt: number
}


const slot = new ResourcePortSlot()

export function configurePetPort(next: ResourcePort | undefined): void {
  slot.configure(next)
}

function readFailureText(view: ResourceReadView): string {
  switch (view.kind) {
    case 'invalid':
      return view.message
    case 'denied':
      return view.reason
    case 'failed':
      return view.error.message
    default:
      return ''
  }
}


export const petCurrentQuery = createQuery<PetCurrentView>('pet.current', async () => {
  const port = await slot.get()
  await port.ready()
  const answer = await port.read(PET_CURRENT_REF, 'current')
  if (answer.kind === 'ok') return answer.value as PetCurrentView
  throw new Error(readFailureText(answer))
})

export function useCurrentPetId(): string | undefined {
  return useSyncExternalStore(petCurrentQuery.subscribe, currentPetId, currentPetId)
}

function currentPetId(): string | undefined {
  return petCurrentQuery.get().data?.pet.id
}


export interface PetRosterEntryView {
  id: string
  name: string
  rig: PetRigSource
  sample: string
}

export const petRosterQuery = createQuery<PetRosterEntryView[]>('pet.roster', async () => {
  const port = await slot.get()
  await port.ready()
  const answer = await port.read(PET_CURRENT_REF, 'roster')
  if (answer.kind !== 'ok') throw new Error(readFailureText(answer))
  const pets = (answer.value as { pets?: unknown } | null)?.pets
  return Array.isArray(pets) ? (pets.filter(isRosterEntry) as PetRosterEntryView[]) : []
})

function isRosterEntry(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return typeof row.id === 'string'
    && typeof row.name === 'string'
    && typeof row.sample === 'string'
    && (typeof row.rig === 'string' || (typeof row.rig === 'object' && row.rig !== null))
}

export function usePetRosterRig(petId: string | undefined): PetRigSource | undefined {
  const pick = (): PetRigSource | undefined =>
    petId === undefined ? undefined : petRosterQuery.get().data?.find((pet) => pet.id === petId)?.rig
  return useSyncExternalStore(petRosterQuery.subscribe, pick, pick)
}


export type PetSayReceiptView =
  | { said: true; utterance: PetUtteranceView }
  | { said: false; reason: 'busy' | 'cooldown' | 'nothing-to-say' }

function outcomeFailureText(outcome: ResourceOutcomeView): string {
  switch (outcome.kind) {
    case 'invalid':
      return outcome.message
    case 'denied':
      return outcome.reason
    case 'aborted':
      return outcome.reason ?? 'aborted'
    case 'failed':
      return outcome.error.message
    default:
      return ''
  }
}

async function doPet(op: string, params: Record<string, unknown>): Promise<string> {
  const port = await slot.get()
  await port.ready()
  const outcome = await port.do(PET_CURRENT_REF, op, params)
  if (outcome.kind === 'ok') return outcome.text
  throw new Error(outcomeFailureText(outcome))
}

export async function adoptPet(id: string): Promise<void> {
  await doPet('adopt', { id })
  const entry = petRosterQuery.get().data?.find((pet) => pet.id === id)
  if (entry) {
    petCurrentQuery.patch((prev) =>
      prev ? { ...prev, pet: { id: entry.id, name: entry.name, rig: entry.rig }, speaking: false, utterances: [] } : prev,
    )
  }
  petCurrentQuery.invalidate()
}

export async function sayPet(text: string): Promise<PetSayReceiptView> {
  const answer = await doPet('say', { mode: 'speak', text })
  return JSON.parse(answer) as PetSayReceiptView
}


export interface PetVoiced {
  id: string
  durationMs?: number
}

interface PetSpeechState {
  latest: PetUtteranceArrival | null
  onAirId: string | null
  hushedId: string | null
  voiced: PetVoiced | null
}

const EMPTY_SPEECH: PetSpeechState = { latest: null, onAirId: null, hushedId: null, voiced: null }
let speech: PetSpeechState = EMPTY_SPEECH
const speechListeners = new Set<() => void>()

function subscribeSpeech(listener: () => void): () => void {
  speechListeners.add(listener)
  return () => {
    speechListeners.delete(listener)
  }
}

function setSpeech(next: Partial<PetSpeechState>): void {
  speech = { ...speech, ...next }
  for (const listener of [...speechListeners]) listener()
}

const getLatest = (): PetUtteranceArrival | null => speech.latest
const getOnAir = (): boolean => speech.onAirId !== null
const getHushedId = (): string | null => speech.hushedId
const getVoiced = (): PetVoiced | null => speech.voiced

function asUtterance(payload: unknown): PetUtteranceView | null {
  if (!payload || typeof payload !== 'object') return null
  const row = payload as Record<string, unknown>
  if (typeof row.id !== 'string' || typeof row.text !== 'string') return null
  if (row.mode !== 'speak' && row.mode !== 'mutter') return null
  return row as unknown as PetUtteranceView
}

function onPetFact(fact: ResourceEventFact): void {
  if (fact.event === 'utterance') {
    const view = asUtterance(fact.payload)
    if (!view) return
    setSpeech({
      latest: {
        id: view.id,
        utterance: { mode: view.mode, text: view.text, ...(view.mode === 'speak' && view.voice === true ? { voice: true } : {}) },
        receivedAt: Date.now(),
      },
      ...(view.mode === 'speak' ? { onAirId: view.id } : {}),
    })
    petCurrentQuery.invalidate()
    return
  }
  if (fact.event === 'voiced') {
    const payload = fact.payload as { utteranceId?: unknown; durationMs?: unknown } | null
    const id = typeof payload?.utteranceId === 'string' ? payload.utteranceId : null
    if (!id) return
    const durationMs = typeof payload?.durationMs === 'number' && payload.durationMs > 0 ? payload.durationMs : undefined
    setSpeech({ voiced: { id, ...(durationMs !== undefined ? { durationMs } : {}) } })
    return
  }
  if (fact.event === 'hushed') {
    const payload = fact.payload as { utteranceId?: unknown } | null
    const id = typeof payload?.utteranceId === 'string' ? payload.utteranceId : null
    if (!id) return
    setSpeech({ hushedId: id, ...(speech.onAirId === id ? { onAirId: null } : {}) })
  }
}

function reconcileOnAir(): void {
  const onAirId = speech.onAirId
  const data = petCurrentQuery.get().data
  if (!onAirId || !data || data.speaking) return
  if (data.utterances.some((utterance) => utterance.id === onAirId)) setSpeech({ onAirId: null })
}

export function usePetUtterance(): PetUtteranceArrival | null {
  return useSyncExternalStore(subscribeSpeech, getLatest, getLatest)
}

export function usePetOnAir(): boolean {
  return useSyncExternalStore(subscribeSpeech, getOnAir, getOnAir)
}

export function usePetVoiced(): PetVoiced | null {
  return useSyncExternalStore(subscribeSpeech, getVoiced, getVoiced)
}

export function usePetHushedId(): string | null {
  return useSyncExternalStore(subscribeSpeech, getHushedId, getHushedId)
}


function fire(op: 'poke' | 'stroke'): void {
  void (async () => {
    const port = await slot.get()
    await port.do(PET_CURRENT_REF, op)
  })().catch(() => undefined)
}

export const petOps = {
  poke: (): void => fire('poke'),
  stroke: (): void => fire('stroke'),
} as const


let openCount = 0
let unsubscribe: (() => void) | undefined
let unsubscribeReconcile: (() => void) | undefined

export async function openPetSource(): Promise<void> {
  openCount += 1
  if (openCount > 1) return
  try {
    const port = await slot.get()
    await port.ready()
    if (openCount === 0) return
    unsubscribe?.()
    unsubscribe = port.onResourceEvent(PET_SCHEME_PREFIX, onPetFact)
    unsubscribeReconcile?.()
    unsubscribeReconcile = petCurrentQuery.subscribe(reconcileOnAir)
    await Promise.all([petCurrentQuery.ensure(), petRosterQuery.ensure()])
  } catch {
  }
}

export function closePetSource(): void {
  if (openCount > 0) openCount -= 1
  if (openCount > 0) return
  unsubscribe?.()
  unsubscribe = undefined
  unsubscribeReconcile?.()
  unsubscribeReconcile = undefined
}

export function resetPetSource(): void {
  openCount = 0
  unsubscribe?.()
  unsubscribe = undefined
  unsubscribeReconcile?.()
  unsubscribeReconcile = undefined
  petCurrentQuery.reset()
  petRosterQuery.reset()
  speech = EMPTY_SPEECH
  for (const listener of [...speechListeners]) listener()
}

export function usePetLive(): void {
  useEffect(() => {
    void openPetSource()
    return () => closePetSource()
  }, [])
}

if (import.meta.hot) {
  import.meta.hot.dispose(resetPetSource)
}
