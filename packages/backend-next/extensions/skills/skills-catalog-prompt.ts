import type { SkillScope } from '@onething/contract/skills'
import type { SystemSegment } from '@onething/contract/stages'
import type { Skill, SkillCatalog } from './skills-scan.js'

export const SKILLS_BUILTIN_SEGMENT = 'skills-builtin'
export const SKILLS_ONETHING_SEGMENT = 'skills-onething'
export const SKILLS_USER_SEGMENT = 'skills-user'
export const SKILLS_PROJECT_SEGMENT = 'skills-project'
export const SKILLS_BUILTIN_SEGMENT_ORDER = 48
export const SKILLS_ONETHING_SEGMENT_ORDER = 49
export const SKILLS_USER_SEGMENT_ORDER = 50
export const SKILLS_PROJECT_SEGMENT_ORDER = 110

export type HasCommand = (skill: Skill) => boolean

export function catalogSegments(catalog: SkillCatalog, intro: string, hasCommand: HasCommand): SystemSegment[] {
  const lists: SystemSegment[] = [
    { id: SKILLS_BUILTIN_SEGMENT, text: skillList('builtin', catalog.builtin, hasCommand), order: SKILLS_BUILTIN_SEGMENT_ORDER },
    { id: SKILLS_ONETHING_SEGMENT, text: skillList('onething', catalog.own, hasCommand), order: SKILLS_ONETHING_SEGMENT_ORDER },
    { id: SKILLS_USER_SEGMENT, text: skillList('user', catalog.user, hasCommand), order: SKILLS_USER_SEGMENT_ORDER },
    { id: SKILLS_PROJECT_SEGMENT, text: skillList('project', catalog.project, hasCommand), order: SKILLS_PROJECT_SEGMENT_ORDER },
  ]
  return lists.filter(({ text }) => text !== '').map((segment, index) => (index === 0 ? { ...segment, text: `${intro}\n${segment.text}` } : segment))
}

function skillList(scope: SkillScope, skills: readonly Skill[], hasCommand: HasCommand): string {
  if (skills.length === 0) return ''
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
