import { z } from 'zod'

export const ICONS_SETTINGS_VERSION = 1

export const iconsSettingsSchema = z.object({
  pack: z.string().min(1).default('builtin').describe('图标包 id:builtin 是内置包;装着的包用 icons.list 列出的 id'),
})

export type IconsSettings = z.infer<typeof iconsSettingsSchema>
