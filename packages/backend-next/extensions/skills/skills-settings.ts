import { z } from 'zod'

export const SKILLS_SETTINGS_VERSION = 1

export const skillsSettingsSchema = z.object({
  disabled: z.array(z.string().min(1)).default([]).describe('关掉的用户级 skill 的名字:不列给模型看,文件不动。项目目录里的同名 skill 照常列。'),
})

export interface SkillsSettings extends Record<string, unknown> {
  readonly disabled: readonly string[]
}
