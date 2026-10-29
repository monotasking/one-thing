# 主题接新后端(2026-10-29)

用户原话:「我们系统的主题色能接入吗?」。桌面连的是新后端,而主题只接在旧后端上:新后端没有主题模块,壳在新后端下也不起主题管道,
颜色停在上一次连旧后端存下的快照,设置页主题一节报「还没有接到新后端」。这一批分四步接上:契约 `theme`(P0)、把旧后端的配色计算
与 18 套内置主题搬进新后端 `extensions/theme/`(P1)、扩展本体与强调色(P2)、壳接上新后端(P3)。新后端那一半的说明在扩展清单的
`description` 与契约里,这份只写壳。

## 1. 结构

- **颜色来源**:`theme/theme-start.ts` 用 `chooseBackend` 挑一只 `ThemeColorsSource`。旧后端还是 `theme/theme-source.ts`(读整份设置
  → 判主题 id → `themes.apply`),新后端是 `data/next/theme-colors-next.ts`(读 `theme.state` → 按偏好与系统明暗定这一档 → `theme.colors`)。
  两边贴表都走 `theme-source.ts` 的 `commitThemeColors`:贴到 `:root`、写快照(贴成了才写,快照下次开机经同一道护栏)、通知
  `onThemeApplied` 的订阅方(一个订阅方抛错不拦别的)。`main.tsx` 启动表那一行从 `requires: LEGACY_RPC` 换成 `requires: 'theme'`,
  旧后端答的是全有,所以两边都起。
- **新后端那只怎么跟着变**:`theme.changed` 信号、断线重连(`onReady` 非首次)、系统明暗变化(只在偏好是 system 时)三条都重取一遍。
  每次重取带一个代号,晚回来的旧一趟不贴(先发后到会把新颜色盖回去,`theme-colors-next.test.ts` 有一条拆掉代号就红的用例)。
- **设置页那一节**:接缝 `data/theme-settings-backend.ts`(读、四条写路、订变化)。旧实现 `theme-settings-backend-legacy.ts` 是原来
  `theme-settings-source.ts` 里那套原样搬过去:每条写路「当场读一份新的整份设置 → 合一格 → 整份写回」,写完立刻
  `refreshThemeFromSettings()` 重贴(推送面也会到,但人正盯着屏幕等它)。新实现 `data/next/theme-settings-next.ts`:`state` + `list`
  拼成同一份 `ThemeSettingsView`,四条写路各是一次 `theme.set`,变化跟 `theme.changed` 与重连。
- **为什么没有改 `ThemePort` 的形状**:旧那只的测试钉着十几条旧后端的行为(判据没变不重贴、载荷直接喂判据……),把端口改成两边通用的
  形状要重写那些测试、动旧路径;旧数据层按规矩冻结,所以新后端另起一只来源、只共用贴表那一截。
- **强调色**:`ThemeSettingsView.accent` 只有新后端给(当前值与七种预设在浅深两档的颜色,颜色由后端 `theme.list` 说,壳不抄一份),
  这一格缺席时那一行不画。旧后端的 `general.colorTheme` 从来没被主题计算读过(`theme-window.ts` 算出来没人用),所以旧后端下不画。
  「跟随主题」那一项的色块是当前主题自带的强调色;七种预设的色块按此刻贴着的明暗档取(`theme/use-applied-color-mode.ts`)。
  `ui/Select` 为此多了一格 `swatch`,与 `previewFont` 同一种做法。

## 2. 三张状态表(强调色一行)

**生命周期**:随外观页挂载;数据是 `themeSettingsQuery` 那一份,订阅在 `startThemeSettingsSource`(幂等,卸载不退)。没有第二种宿主形态。

**UI 生命状态**

| 态 | 判据 | 屏幕上 |
| --- | --- | --- |
| 还没问到 | `!data` | 这一行不画(要等后端说它有没有强调色) |
| 旧后端 | `data.accent` 缺席 | 不画 |
| 读到了 | `data.accent` 在 | 一格下拉:跟随主题 + 后端给的预设,各带色块 |
| 写失败 | `theme.set` 拒了或连不上 | `notify` 一句,乐观值翻回后端那一份 |
| 别处改了 | `theme.changed` | 重读,行上换成新的那一种,颜色同时重贴 |

**UI 交互状态**:随 `ui/Select` 全套(rest / hover / 焦点 / 展开 / 选中打勾);写是乐观的,没有单独的进行中皮。

## 3. 验证

- 单测:`theme-colors-next.test.ts`(8 条,含先发后到)、`theme-settings-next.test.ts`(5 条)、`theme-settings.test.tsx` 强调色三条、
  `Select.test.tsx` 色块一条;旧后端那一路原有的 71 条照绿。
- 真机(浏览器壳 + 本 worktree 的新后端,临时 store):开机即贴 flexoki 浅色 654 个变量;选紫色后 `--accent` 与
  `--ui-action-primary-bg` 都从 `#205EA6` 变成 `#5E409D`、底色不动、发送键跟着变;切深色、深色主题换 Dracula 后贴的是 dracula 的
  648 个变量,强调色用深色那一档 `#8B7EC8`;刷新之后照旧;主题一节与展开的强调色菜单 axe 零违例。
