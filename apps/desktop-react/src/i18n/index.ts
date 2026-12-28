import { useMemo } from 'react'
import { useStageStore } from '../stage/store'
import { resolveLang, translate, type MessageKey, type MessageVars, type TFn } from './dict'

/**
 * 自建 i18n:零依赖、类型安全、无运行时兜底。
 *
 * 三条规矩:
 * 1. zh.ts 是键的**定义处**(`as const`),MessageKey = keyof typeof zh;
 *    en.ts 声明成 Record<MessageKey, string> —— 漏译在 typecheck 就红,不到运行时。
 * 2. 组件里不落字面 UI 文案(与不落字面色值同级,见 styles/global.css 顶部铁律),
 *    组件用 useT();非组件上下文(纯函数 / 投影)用 t()。
 * 3. locale 存在 stage store 的设置里并持久化,'system' 用 navigator.language 判 zh 前缀。
 *
 * ── 边界:什么进字典,什么不进 ────────────────────────────────────────────
 * 进:界面外壳文案 —— 按钮、菜单项、分段器选项、占位符、aria-label、字段标签、
 *     快捷键条说明、面包屑、组头(「独立会话」「不属于任何项目」)、kind 徽文本。
 * 不进:**模拟的用户数据** —— 会话标题 / 摘要 / 章节 / 消息正文、终端输出、
 *     diff 内容、文件树条目、项目名与路径。它们是「这批 mock 的事实」,不是界面文案,
 *     原样留在数据文件里:expose/data.ts、data/chat-mock.ts、content/*Mock.tsx。
 * 判据只有一句:**换一门语言,它该不该跟着变?** 该 → 进字典;不该 → 留 mock。
 * ──────────────────────────────────────────────────────────────────────
 */
export { format, isMessageKey, LOCALES, plural, resolveLang, translate } from './dict'
export type { Lang, Locale, MessageKey, MessageVars, TFn } from './dict'

/**
 * 非组件上下文用的 t:当场读一次 store。
 * 组件里别用它 —— 它不订阅,切语言不会重渲染;组件用 useT()。
 */
export function t(key: MessageKey, vars?: MessageVars): string {
  return translate(resolveLang(useStageStore.getState().locale), key, vars)
}

/** 组件用的 t:订阅 locale,切语言当场生效。 */
export function useT(): TFn {
  const locale = useStageStore((st) => st.locale)
  return useMemo(() => {
    const lang = resolveLang(locale)
    return (key: MessageKey, vars?: MessageVars) => translate(lang, key, vars)
  }, [locale])
}
