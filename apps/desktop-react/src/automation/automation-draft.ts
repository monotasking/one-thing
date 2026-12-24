import { create } from 'zustand'
import type { AutomationPlan } from './automation-plan'
import { planReady } from './automation-plan'
import { findWhen, withoutWhen, type WhenPhrase } from './automation-phrase'

export interface AutomationSentence {
  readonly text: string
  readonly picked: AutomationPlan | null
}

export interface SentenceReading {
  readonly phrase: WhenPhrase | null
  readonly plan: AutomationPlan | null
  readonly what: string
}

export const EMPTY_SENTENCE: AutomationSentence = { text: '', picked: null }

export function readSentence(sentence: AutomationSentence): SentenceReading {
  const phrase = sentence.picked ? null : findWhen(sentence.text)
  return { phrase, plan: sentence.picked ?? phrase?.plan ?? null, what: withoutWhen(sentence.text, phrase) }
}

export function typeInto(sentence: AutomationSentence, text: string): AutomationSentence {
  return { text, picked: sentence.picked && findWhen(text) ? null : sentence.picked }
}

export function pickWhen(sentence: AutomationSentence, plan: AutomationPlan): AutomationSentence {
  const { phrase, what } = readSentence(sentence)
  return { text: phrase ? what : sentence.text, picked: plan }
}

export function sentenceReady(reading: SentenceReading): boolean {
  return reading.plan !== null && planReady(reading.plan) && reading.what !== ''
}

interface NewAutomationState extends AutomationSentence {
  readonly workdir: string | null | undefined
  setText(text: string): void
  setPlan(plan: AutomationPlan): void
  setWorkdir(workdir: string | null): void
  clear(): void
}

export const useNewAutomation = create<NewAutomationState>()((set) => ({
  ...EMPTY_SENTENCE,
  workdir: undefined,
  setText: (text) => set((state) => typeInto(state, text)),
  setPlan: (plan) => set((state) => pickWhen(state, plan)),
  setWorkdir: (workdir) => set({ workdir }),
  clear: () => set({ ...EMPTY_SENTENCE, workdir: undefined }),
}))
