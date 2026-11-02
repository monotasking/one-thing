import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { ContractError } from '@onething/contract/contract-define'
import { THEME_ACCENT_PRESETS, THEME_ERRORS, themeContract, type ThemeColors, type ThemeMode, type ThemeState } from '@onething/contract/theme'
import { defineExtension, invalidInput, type ExtensionDefinition } from '@onething/backend-next/extension'
import { ACCENT_PRESET_COLORS, accentOverrides } from './theme-accent.js'
import { BUILTIN_THEMES, DEFAULT_THEME_ID, findBuiltinTheme, themeHasMode, themeSummaryOf, themeVariables } from './theme-catalog.js'
import { THEME_SETTINGS_VERSION, themeSettingsSchema, type ThemeSettings } from './theme-settings.js'

function stateOf(settings: ThemeSettings): ThemeState {
  return { preference: settings.preference, lightThemeId: settings.lightThemeId, darkThemeId: settings.darkThemeId, accent: settings.accent }
}

function requireThemeFor(id: string, mode: ThemeMode): void {
  const theme = findBuiltinTheme(id)
  if (theme === undefined) throw new ContractError('THEME_NOT_FOUND', THEME_ERRORS.THEME_NOT_FOUND)
  if (!themeHasMode(theme, mode)) throw new ContractError('THEME_WRONG_MODE', THEME_ERRORS.THEME_WRONG_MODE)
}

function colorsOf(settings: ThemeSettings, mode: ThemeMode): ThemeColors {
  const chosen = mode === 'light' ? settings.lightThemeId : settings.darkThemeId
  const theme = findBuiltinTheme(chosen) ?? findBuiltinTheme(DEFAULT_THEME_ID)!
  return { themeId: theme.id, mode, accent: settings.accent, variables: themeVariables(theme, mode, accentOverrides(settings.accent, mode)) }
}

export const themeExtension: ExtensionDefinition = defineExtension({
  manifest: {
    id: 'theme',
    name: '界面配色',
    version: '0.0.0',
    description: '界面配色:设置 theme 那一节全局一份(scope global):{ preference, lightThemeId, darkThemeId, accent }。preference 是 system / light / dark,明暗由客户端判(system 时看系统),后端只按客户端说的那一档算。主题是内置的 19 套(onething 缺省;其余 18 套的配色计算从旧后端原样搬来,flexoki 与 gruvbox-light 的浅色档按 base46 的映射重填了面层与选中色,别的颜色表与旧后端逐键相等),不读用户的主题文件夹。accent 是 theme 时用主题自带的强调色;是 blue / purple / green / orange / pink / cyan / red 时把主题的强调色换成那一种(浅色用深一档、深色用亮一档),按钮、焦点、选中这些由强调色派生的颜色跟着重算。契约 theme:list 查询(主题、明暗档与预览四色)、state 查询、colors 查询(按 light / dark 答整张 CSS 变量表;设置里的主题不在了就落回 onething)、set 命令(只改给了的格;主题不存在或没有那一档就拒),设置一变(经 set 或手改设置文件)发 theme.changed。',
    settings: { version: THEME_SETTINGS_VERSION, scope: 'global', schema: themeSettingsSchema },
  },
  activate(api) {
    const settings = (): ThemeSettings => api.settings.get<ThemeSettings>()
    api.settings.onChange(() => api.signals.emit('theme.changed', stateOf(settings())))
    const routes = new Hono()
    routes.post('/api/theme/list', zValidator('json', themeContract.queries.list.input, invalidInput), (c) => c.json({ themes: BUILTIN_THEMES.map(themeSummaryOf), accents: THEME_ACCENT_PRESETS.map((id) => ({ id, ...ACCENT_PRESET_COLORS[id] })) }))
    routes.post('/api/theme/state', zValidator('json', themeContract.queries.state.input, invalidInput), (c) => c.json(stateOf(settings())))
    routes.post('/api/theme/colors', zValidator('json', themeContract.queries.colors.input, invalidInput), (c) => c.json(colorsOf(settings(), c.req.valid('json').mode)))
    routes.post('/api/theme/set', zValidator('json', themeContract.commands.set.input, invalidInput), async (c) => {
      const input = c.req.valid('json')
      if (input.lightThemeId !== undefined) requireThemeFor(input.lightThemeId, 'light')
      if (input.darkThemeId !== undefined) requireThemeFor(input.darkThemeId, 'dark')
      const patch = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined))
      if (Object.keys(patch).length > 0) await api.settings.patch(patch)
      return c.json(stateOf(settings()))
    })
    api.http.mount(routes, [themeContract])
  },
})
