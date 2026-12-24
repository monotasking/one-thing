import { chooseBackend } from './backends'
import { NextSkillsBackend } from './next/skills-next'

const builtNext: { current?: NextSkillsBackend } = {}

const nextSkills = (): NextSkillsBackend => {
  builtNext.current = new NextSkillsBackend()
  return builtNext.current
}

export function skillSwitchesBackend(): NextSkillsBackend | undefined {
  return chooseBackend({ next: nextSkills })
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    builtNext.current?.close()
    builtNext.current = undefined
  })
}
