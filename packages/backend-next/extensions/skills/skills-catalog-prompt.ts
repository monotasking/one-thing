import type { SkillScope } from '@onething/contract/skills'
import type { SystemSegment } from '@onething/contract/stages'
import type { Skill, SkillCatalog } from './skills-scan.js'

export const SKILLS_USER_SEGMENT = 'skills-user'
export const SKILLS_PROJECT_SEGMENT = 'skills-project'
export const SKILLS_USER_SEGMENT_ORDER = 50
export const SKILLS_PROJECT_SEGMENT_ORDER = 110

export type HasCommand = (skill: Skill) => boolean

export function catalogSegments(catalog: SkillCatalog, intro: string, hasCommand: HasCommand): SystemSegment[] {
  const segments: SystemSegment[] = []
  if (catalog.user.length > 0) segments.push({ id: SKILLS_USER_SEGMENT, text: `${intro}\n${skillList('user', catalog.user, hasCommand)}`, order: SKILLS_USER_SEGMENT_ORDER })
  if (catalog.project.length > 0) {
    const list = skillList('project', catalog.project, hasCommand)
    segments.push({ id: SKILLS_PROJECT_SEGMENT, text: catalog.user.length > 0 ? list : `${intro}\n${list}`, order: SKILLS_PROJECT_SEGMENT_ORDER })
  }
  return segments
}

function skillList(scope: SkillScope, skills: readonly Skill[], hasCommand: HasCommand): string {
  const entries = skills.map((skill) => [
    '  <skill>',
    `    <name>${escapeXml(skill.name)}</name>`,
    `    <description>${escapeXml(skill.description)}</description>`,
    `    <location>${escapeXml(skill.location)}</location>`,
    ...(hasCommand(skill) ? [`    <command>${escapeXml(skill.name)}</command>`] : []),
    '  </skill>',
  ].join('\n'))
  return [`<available_skills scope="${scope}">`, ...entries, '</available_skills>'].join('\n')
}

function escapeXml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}
