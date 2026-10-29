import { z } from 'zod'
import { themeAccentSchema, themePreferenceSchema, type ThemeAccent, type ThemePreference } from '@onething/contract/theme'
import { DEFAULT_THEME_ID } from './theme-catalog.js'

export const THEME_SETTINGS_VERSION = 1

export const themeSettingsSchema = z.object({
  preference: themePreferenceSchema.default('system').describe('system:跟随系统的明暗;light / dark:固定用那一档。'),
  lightThemeId: z.string().min(1).default(DEFAULT_THEME_ID).describe('浅色时用哪一套主题。'),
  darkThemeId: z.string().min(1).default(DEFAULT_THEME_ID).describe('深色时用哪一套主题。'),
  accent: themeAccentSchema.default('theme').describe('theme:用主题自带的强调色;blue / purple / green / orange / pink / cyan / red:换成那一种。'),
})

export interface ThemeSettings extends Record<string, unknown> {
  readonly preference: ThemePreference
  readonly lightThemeId: string
  readonly darkThemeId: string
  readonly accent: ThemeAccent
}
