import { z } from 'zod'

export const SKILLS_SETTINGS_VERSION = 1

export const skillsSettingsSchema = z.object({
  disabled: z.array(z.string().min(1)).default([]).describe('关掉的 skill 的名字,管 onething 层与用户层:不列给模型看,文件不动。项目目录里的同名 skill 照常列。'),
  trusted: z.record(z.string(), z.string()).default({}).describe('设成以后自动的 skill 命令:键是 skill 目录的真实路径,值是当时目录内容的 sha256。内容变了就不算数,重新问。'),
})

export interface SkillsSettings extends Record<string, unknown> {
  readonly disabled: readonly string[]
  readonly trusted: Readonly<Record<string, string>>
}
