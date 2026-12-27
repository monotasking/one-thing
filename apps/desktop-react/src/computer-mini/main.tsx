import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../assets/fonts/fonts.css'
import '../styles/global.css'
import { connectNext, nextApi } from '../data/next/next-connection'
import { nextStream } from '../data/next/next-stream'
import { resolveLang, translate, type Locale, type MessageKey, type MessageVars } from '../i18n/dict'
import { computerMiniWindowViaHost } from '../platform/host'
import { restoreThemeSnapshot } from '../theme/theme-source'
import { ComputerMini } from './ComputerMini'
import { defaultMiniDeps, MiniSource } from '../data/next/computer-mini-next'

/**
 * **电脑操控小窗口的页面入口**(第三期;`computer-mini.html`,主进程 `electron/main.ts` 的 `createComputerMiniWindow` 加载它)。
 *
 * 它不跑整套壳(`src/main.tsx`):不进工作台、不报导航、不认领资源,只经 `host:connection` 连同一台新后端,
 * 订 computer.activity 与 computer.status。主题与语言照抄主窗口留在 localStorage 里的那一份(只读,不写回),
 * 所以不 import stage store —— 两扇窗共用同一份 localStorage,这扇窗不该有机会改主窗口的布局。
 */

restoreThemeSnapshot()

/** 主窗口存在 `onething.stage` 里的语言设置;读不到当「跟系统」。只读。 */
function storedLocale(): Locale {
  try {
    const raw = JSON.parse(localStorage.getItem('onething.stage') ?? 'null') as { state?: { locale?: unknown } } | null
    const locale = raw?.state?.locale
    return locale === 'zh' || locale === 'en' ? locale : 'system'
  } catch {
    return 'system'
  }
}

const lang = resolveLang(storedLocale())
const t = (key: MessageKey, vars?: MessageVars) => translate(lang, key, vars)
document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en'
document.title = t('computer.mini.title')

const source = new MiniSource(defaultMiniDeps(nextApi, nextStream))

async function connect(): Promise<void> {
  const host = (window as unknown as { onethingHost?: { getConnection(): Promise<{ ok: true; baseUrl: string; token?: string } | { ok: false; error: string }> } }).onethingHost
  if (!host) return
  const result = await host.getConnection()
  if (!result.ok) return
  connectNext({ baseUrl: result.baseUrl, ...(result.token ? { token: result.token } : {}) })
  source.start()
}

void connect()

const root = document.getElementById('root')
if (root) {
  createRoot(root).render(
    <StrictMode>
      <ComputerMini
        source={source}
        t={t}
        onBack={(sessionId) => void computerMiniWindowViaHost({ op: 'openSession', sessionId })}
        onCollapse={() => void computerMiniWindowViaHost({ op: 'collapse' })}
      />
    </StrictMode>,
  )
}
