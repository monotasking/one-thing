import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const THEME_MODES = ['light', 'dark'] as const

export const themeModeSchema = z.enum(THEME_MODES)

export type ThemeMode = z.infer<typeof themeModeSchema>

export const themePreferenceSchema = z.enum(['system', ...THEME_MODES])

export type ThemePreference = z.infer<typeof themePreferenceSchema>

export const THEME_ACCENT_PRESETS = ['blue', 'purple', 'green', 'orange', 'pink', 'cyan', 'red'] as const

export const themeAccentPresetSchema = z.enum(THEME_ACCENT_PRESETS)

export type ThemeAccentPreset = z.infer<typeof themeAccentPresetSchema>

export const themeAccentSchema = z.enum(['theme', ...THEME_ACCENT_PRESETS])

export type ThemeAccent = z.infer<typeof themeAccentSchema>

const themePreviewSchema = z.object({ background: z.string(), sidebar: z.string(), accent: z.string(), text: z.string() })

export const themeSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  colorScheme: z.enum(['light', 'dark', 'both']),
  preview: themePreviewSchema,
  lightPreview: themePreviewSchema.optional(),
})

export type ThemeSummary = z.infer<typeof themeSummarySchema>

export const themeAccentSwatchSchema = z.object({ id: themeAccentPresetSchema, light: z.string(), dark: z.string() })

export type ThemeAccentSwatch = z.infer<typeof themeAccentSwatchSchema>

export const themeStateSchema = z.object({
  preference: themePreferenceSchema,
  lightThemeId: z.string(),
  darkThemeId: z.string(),
  accent: themeAccentSchema,
})

export type ThemeState = z.infer<typeof themeStateSchema>

export const themeColorsSchema = z.object({
  themeId: z.string(),
  mode: themeModeSchema,
  accent: themeAccentSchema,
  variables: z.record(z.string(), z.string()),
})

export type ThemeColors = z.infer<typeof themeColorsSchema>

export const THEME_ERRORS = {
  THEME_NOT_FOUND: '没有这个主题',
  THEME_WRONG_MODE: '这个主题没有这一档(浅色主题不能当深色主题用,反之亦然)',
} as const

export const themeContract = defineContract('theme', '界面配色(扩展 theme 的):明暗偏好、浅色与深色各用哪一套主题、强调色,全局一份,存在设置 theme 那一节。主题是内置的 18 套(theme 扩展自带,不读用户的主题文件夹)。颜色表由后端算:客户端说此刻是浅色还是深色(偏好是 system 时由客户端按系统明暗决定),后端按那一档选中的主题与强调色算出整张 CSS 变量表(名字带 -- 前缀,值是能直接写进样式表的字符串),客户端原样贴到页面根上。', {
  commands: {
    set: {
      description: '改配色设置,只改给了的那几格,答改完之后的 state,并发 theme.changed。lightThemeId / darkThemeId 要是 list 里有的主题(THEME_NOT_FOUND),而且那套主题要有这一档:colorScheme 是 both 的两档都行,light 的只能当浅色,dark 的只能当深色(THEME_WRONG_MODE);不合就拒,设置不动。accent 是 theme 时用主题自带的强调色,是七种预设之一时把主题的强调色换成那一种,由它派生的各档颜色跟着重算',
      input: z.object({
        preference: themePreferenceSchema.optional(),
        lightThemeId: z.string().min(1).optional(),
        darkThemeId: z.string().min(1).optional(),
        accent: themeAccentSchema.optional(),
      }),
      output: themeStateSchema,
    },
  },
  queries: {
    list: {
      description: '能选的主题,按内置顺序。colorScheme 说它有哪几档(light / dark / both);preview 是画选择卡用的四个颜色,both 的主题里它是深色那一档,浅色那一档在 lightPreview。accents 是七种强调色预设在浅色、深色两档各换成什么颜色,按 blue、purple、green、orange、pink、cyan、red 的顺序',
      input: z.object({}),
      output: z.object({ themes: z.array(themeSummarySchema), accents: z.array(themeAccentSwatchSchema) }),
    },
    state: {
      description: '此刻的配色设置。从没存过时是缺省:偏好 system,浅色 onething,深色 onething,强调色 theme',
      input: z.object({}),
      output: themeStateSchema,
    },
    colors: {
      description: '这一档此刻的整张颜色表:mode 是 light 用 lightThemeId,dark 用 darkThemeId,再套上 accent。同样的设置与 mode 每次答同样的表',
      input: z.object({ mode: themeModeSchema }),
      output: themeColorsSchema,
    },
  },
  signals: {
    'theme.changed': { description: '配色设置变了(经 set 改的,或设置文件被人手改的);payload 是新的 state,客户端按它重取 colors', payload: themeStateSchema, recover: 'state' },
  },
  errors: THEME_ERRORS,
})

export type ThemeContract = typeof themeContract
