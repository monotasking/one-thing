import { openDirectoryPanel, sessionDirOf } from './dir-open'
import { skillsPort } from '../data/skills-port'
import { useSkillsSource } from '../data/skills-source'
import type { SkillEntry } from '../data/skills-source'

export async function openSkillDirectory(skillId: string): Promise<boolean> {
  if (!skillId) return false
  const lookup = (): SkillEntry | undefined => useSkillsSource.getState().byId.get(skillId)

  let entry = lookup()
  if (!entry) {
    await useSkillsSource.getState().ensureSkills(sessionDirOf())
    entry = lookup()
  }
  if (entry?.directoryPath) {
    return openDirectoryPanel(entry.directoryPath)
  }

  try {
    const port = await skillsPort()
    if (!port.openDirectory) return false
    const response = await port.openDirectory(skillId)
    return response.success === true
  } catch {
    return false
  }
}

export async function openSkillNamed(name: string): Promise<boolean> {
  if (!name) return false
  const wanted = name.toLowerCase()
  const lookup = (): string | undefined => {
    for (const [id, entry] of useSkillsSource.getState().byId) {
      if (entry.name.toLowerCase() === wanted) return id
    }
    return undefined
  }

  let id = lookup()
  if (!id) {
    await useSkillsSource.getState().ensureSkills(sessionDirOf())
    id = lookup()
  }
  return id ? openSkillDirectory(id) : false
}
