import path from 'node:path'
import type { ExtensionApi } from '@onething/backend-next/extension'
import type { Skill } from './skills-scan.js'

export const SKILL_SECRETS_FIELD = 'onething-secrets'

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

export interface SkillSecretState {
  readonly name: string
  readonly filled: boolean
}

export function secretNamesOf(skill: Skill): readonly string[] {
  return [...new Set((skill.metadata[SKILL_SECRETS_FIELD] ?? '').split(/\s+/).filter((name) => name !== ''))]
}

export function secretsProblemOf(skill: Skill): string | null {
  const wrong = secretNamesOf(skill).filter((name) => !ENV_NAME.test(name))
  return wrong.length === 0 ? null : `${SKILL_SECRETS_FIELD} 里的「${wrong.join('、')}」不能当环境变量名(只许字母、数字与下划线,不以数字开头,几个名字用空格分开);没有登记成命令`
}

export class SkillSecrets {
  constructor(private readonly secrets: ExtensionApi['secrets']) {}

  async states(skill: Skill): Promise<SkillSecretState[]> {
    const values = await this.valuesOf(skill)
    return secretNamesOf(skill).map((name) => ({ name, filled: values[name] !== undefined }))
  }

  async valuesOf(skill: Skill): Promise<Readonly<Record<string, string>>> {
    const found = await Promise.all(secretNamesOf(skill).map(async (name) => [name, await this.secrets.get(keyOf(skill, name))] as const))
    return Object.fromEntries(found.filter((entry): entry is readonly [string, string] => entry[1] !== null))
  }

  async locked(): Promise<boolean> {
    return (await this.secrets.status()).state === 'locked'
  }

  set(skill: Skill, name: string, value: string): Promise<void> {
    return this.secrets.set(keyOf(skill, name), value)
  }

  async clear(skill: Skill, name: string): Promise<void> {
    await this.secrets.delete(keyOf(skill, name))
  }
}

function keyOf(skill: Skill, name: string): string {
  return `${path.dirname(skill.realLocation)}#${name}`
}
