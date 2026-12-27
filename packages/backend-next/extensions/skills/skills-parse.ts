import { parse as parseYaml } from 'yaml'
import type { SkillProblem } from '@onething/contract/skills'

export const SKILL_NAME_MAX_CHARS = 64
export const SKILL_DESCRIPTION_MAX_CHARS = 1024
export const SKILL_COMPATIBILITY_MAX_CHARS = 500

const SKILL_NAME_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/
const FRONTMATTER_FENCE = '---'
const TOP_LEVEL_FIELD = /^([A-Za-z0-9_-]+):[ \t]+(.+)$/
const ALREADY_QUOTED_OR_BLOCK = /^["'|>[{]/

export interface ParsedSkill {
  readonly name: string
  readonly description: string
  readonly license: string | null
  readonly compatibility: string | null
  readonly metadata: Readonly<Record<string, string>>
  readonly allowedTools: string | null
}

export interface SkillParse {
  readonly skill: ParsedSkill | null
  readonly problems: readonly Omit<SkillProblem, 'scope'>[]
}

export function parseSkill(text: string, dirName: string, location: string): SkillParse {
  const problems: Omit<SkillProblem, 'scope'>[] = []
  const warn = (message: string): void => { problems.push({ location, level: 'warning', message }) }
  const fail = (message: string): SkillParse => ({ skill: null, problems: [...problems, { location, level: 'error', message }] })
  const front = frontmatterOf(text)
  if (front === null) return fail('SKILL.md 开头没有用 --- 包着的 YAML frontmatter')
  const fields = yamlFields(front) ?? yamlFields(quoteColonValues(front))
  if (fields === null) return fail('frontmatter 不是合法的 YAML,给含冒号的值补上引号之后也解析不了')
  const description = typeof fields.description === 'string' ? fields.description.trim() : ''
  if (description === '') return fail('frontmatter 里没有 description,或它是空的')
  if (description.length > SKILL_DESCRIPTION_MAX_CHARS) warn(`description 有 ${description.length} 字,规范上限 ${SKILL_DESCRIPTION_MAX_CHARS}`)
  return { skill: {
    name: nameOf(fields.name, dirName, warn),
    description,
    license: optionalText(fields.license, 'license', warn),
    compatibility: compatibilityOf(fields.compatibility, warn),
    metadata: metadataOf(fields.metadata, warn),
    allowedTools: allowedToolsOf(fields['allowed-tools'], warn),
  }, problems }
}

function frontmatterOf(text: string): string | null {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/)
  if (lines[0]?.trim() !== FRONTMATTER_FENCE) return null
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === FRONTMATTER_FENCE)
  return end < 0 ? null : lines.slice(1, end).join('\n')
}

function yamlFields(source: string): Record<string, unknown> | null {
  try {
    const value: unknown = parseYaml(source)
    if (value === null || value === undefined) return {}
    return typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function quoteColonValues(source: string): string {
  return source.split('\n').map((line) => {
    const field = TOP_LEVEL_FIELD.exec(line)
    if (field === null) return line
    const value = field[2].trim()
    if (!value.includes(':') || ALREADY_QUOTED_OR_BLOCK.test(value)) return line
    return `${field[1]}: "${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
  }).join('\n')
}

function nameOf(raw: unknown, dirName: string, warn: (message: string) => void): string {
  if (typeof raw !== 'string' || raw.trim() === '') {
    warn(`frontmatter 里没有 name,用目录名 ${dirName}`)
    return dirName
  }
  const name = raw.trim()
  if (name.length > SKILL_NAME_MAX_CHARS) warn(`name 有 ${name.length} 字,规范上限 ${SKILL_NAME_MAX_CHARS}`)
  if (!SKILL_NAME_PATTERN.test(name)) warn(`name「${name}」只许小写字母、数字与单个连字符,不以连字符开头或结尾`)
  if (name !== dirName) warn(`name「${name}」与目录名「${dirName}」不同`)
  return name
}

function optionalText(raw: unknown, field: string, warn: (message: string) => void): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw === 'string') return raw
  warn(`${field} 不是字符串,没有采用`)
  return null
}

function compatibilityOf(raw: unknown, warn: (message: string) => void): string | null {
  const text = optionalText(raw, 'compatibility', warn)
  if (text !== null && text.length > SKILL_COMPATIBILITY_MAX_CHARS) warn(`compatibility 有 ${text.length} 字,规范上限 ${SKILL_COMPATIBILITY_MAX_CHARS}`)
  return text
}

function metadataOf(raw: unknown, warn: (message: string) => void): Readonly<Record<string, string>> {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    warn('metadata 不是键值表,没有采用')
    return {}
  }
  const entries = Object.entries(raw as Record<string, unknown>)
  const scalar = entries.filter((entry): entry is [string, string | number | boolean] => ['string', 'number', 'boolean'].includes(typeof entry[1]))
  if (scalar.length < entries.length) warn('metadata 里有不是字符串的值,没有采用那几格')
  return Object.fromEntries(scalar.map(([key, value]) => [key, String(value)]))
}

function allowedToolsOf(raw: unknown, warn: (message: string) => void): string | null {
  if (Array.isArray(raw) && raw.every((item) => typeof item === 'string')) return raw.join(' ')
  return optionalText(raw, 'allowed-tools', warn)
}
