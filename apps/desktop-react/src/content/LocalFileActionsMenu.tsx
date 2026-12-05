import { useEffect, useRef, useState } from 'react'
import { useT, type MessageKey } from '../i18n'
import { COPY_FEEDBACK_MS } from '../components/motion'
import { canRunClientActions } from '../platform/host'
import { localFileActions } from './local-file-actions'
import { Menu, MenuItem } from '../ui/Menu'

/**
 * **一条本机文件链接的右键动作表**(2026-11-24)。
 *
 * 与浏览器链接那张表同形(图标托底、复制就地反馈),但几行说的都是文件的事:
 * 打开文件 / 在浏览器中打开 / 在文件管理器中显示 / 复制路径。浏览器那两行
 * (内置 / 默认)在这里没有意义 —— 一条 `/Users/…/a.md` 交给浏览器只会得到一页源码。
 *
 * ── 动作本身不在这只文件里(2026-11-27)──────────────────────────────────
 * 有哪几行、点了做什么,全在 `content/local-file-actions` —— 正文里那枚**文件
 * chip**(`references/kinds/file.ts` 的 `actions`)读的是同一份表。这里只决定
 * 「弹在哪儿、浏览器壳里哪几行按不动」。判词(含 `~` 怎么展、html 那一行为什么
 * 只有 html 有)都在那只文件的文件头上。
 */

export function LocalFileActionsMenu({
  path,
  x,
  y,
  onClose,
}: {
  path: string
  x: number
  y: number
  onClose(): void
}) {
  const t = useT()
  const [feedback, setFeedback] = useState<{ id: string; key: MessageKey } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  /**
   * 本机动作那几行要这台客户端有那条口(浏览器壳没有)。按钮照旧画着、
   * 按不动 —— 与从前「在文件管理器中显示」同一档,理由也同一句。
   */
  const canOpen = canRunClientActions()

  useEffect(() => () => clearTimeout(timer.current), [])

  return (
    <Menu x={x} y={y} onClose={onClose}>
      {localFileActions(path).map((action) => (
        <MenuItem
          key={action.id}
          icon={action.icon}
          iconBox
          {...(action.iconTone ? { iconTone: action.iconTone } : {})}
          testId={`file-link-action-${action.id}`}
          disabled={action.desktopOnly === true && !canOpen}
          onClick={() => {
            /*
             * 有就地反馈的那一行(复制)**不关菜单**:关掉就没地方落「已复制」
             * 了。其余几行点完就关。
             */
            if (action.feedback) {
              const keys = action.feedback
              void Promise.resolve(action.run())
                .then((ok) => {
                  setFeedback({ id: action.id, key: ok ? keys.done : keys.failed })
                })
                .catch(() => {
                  setFeedback({ id: action.id, key: keys.failed })
                })
                .finally(() => {
                  clearTimeout(timer.current)
                  timer.current = setTimeout(() => setFeedback(null), COPY_FEEDBACK_MS)
                })
              return
            }
            onClose()
            void action.run()
          }}
        >
          {feedback?.id === action.id ? t(feedback.key) : t(action.labelKey)}
        </MenuItem>
      ))}
    </Menu>
  )
}
