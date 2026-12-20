import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import {
  DEFAULT_READING_AXES,
  READING_PERSIST_VERSION,
  TYPOGRAPHY_DEFAULTS,
  clampReadingAxes,
  migrateReadingAxes,
  motionTier,
  type MotionTier,
  type ReadingAxes,
  type ReadingBodyFont,
  type ReadingCjkFont,
  type ReadingHeadingFont,
  READING_PRESETS,
  type ReadingPresetId,
  type ReadingMonoFont,
} from './types'

interface ReadingStore extends ReadingAxes {
  setFontSize: (v: number) => void
  setLeading: (v: number) => void
  setFlow: (v: number) => void
  setHeadingGap: (v: number) => void
  setMeasure: (v: number) => void
  setPreset: (v: ReadingPresetId) => void
  setBodyFont: (v: ReadingBodyFont) => void
  setCjkFont: (v: ReadingCjkFont) => void
  setHeadingFont: (v: ReadingHeadingFont) => void
  setMonoFont: (v: ReadingMonoFont) => void
  resetTypography: () => void
  setMotion: (v: MotionTier) => void
}

export const useReadingStore = create<ReadingStore>()(
  persist(
    (set) => ({
      ...DEFAULT_READING_AXES,
      setFontSize: (fontSize) => set({ fontSize }),
      setLeading: (leading) => set({ leading }),
      setFlow: (flow) => set({ flow }),
      setHeadingGap: (headingGap) => set({ headingGap }),
      setMeasure: (measure) => set({ measure }),
      setPreset: (id) => set({ ...READING_PRESETS[id] }),
      setBodyFont: (bodyFont) => set({ bodyFont }),
      setCjkFont: (cjkFont) => set({ cjkFont }),
      setHeadingFont: (headingFont) => set({ headingFont }),
      setMonoFont: (monoFont) => set({ monoFont }),
      resetTypography: () => set({ ...TYPOGRAPHY_DEFAULTS }),
      setMotion: (motion) => set({ motion, motionChosen: true }),
    }),
    {
      name: 'onething.reading',
      version: READING_PERSIST_VERSION,
      storage: createJSONStorage(() => localStorage),
      migrate: (persisted, version) => migrateReadingAxes(persisted, version) as ReadingStore,
      merge: (persisted, current) => ({
        ...current,
        ...clampReadingAxes(persisted as Partial<ReadingAxes> | undefined),
      }),
      partialize: (s) => ({
        fontSize: s.fontSize,
        leading: s.leading,
        flow: s.flow,
        headingGap: s.headingGap,
        measure: s.measure,
        bodyFont: s.bodyFont,
        cjkFont: s.cjkFont,
        headingFont: s.headingFont,
        monoFont: s.monoFont,
        motion: s.motion,
        motionChosen: s.motionChosen,
      }),
    },
  ),
)

export function readingAxes(state: ReadingStore): ReadingAxes {
  return {
    fontSize: state.fontSize,
    leading: state.leading,
    flow: state.flow,
    headingGap: state.headingGap,
    measure: state.measure,
    bodyFont: state.bodyFont,
    cjkFont: state.cjkFont,
    headingFont: state.headingFont,
    monoFont: state.monoFont,
    motion: state.motion,
    motionChosen: state.motionChosen,
  }
}

export function effectiveMotionTier(state: ReadingStore, systemPrefersReduced: boolean): MotionTier {
  return motionTier(readingAxes(state), systemPrefersReduced)
}
