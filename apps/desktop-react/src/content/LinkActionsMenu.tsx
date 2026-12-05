import { useEffect, useRef, useState } from 'react'
import { useT } from '../i18n'
import { notify } from '../services/notify'
import { COPY_FEEDBACK_MS } from '../components/motion'
import { Menu, MenuItem } from '../ui/Menu'
import { linkActions } from './link-open'
import type { MessageKey } from '../i18n'

/**
 * **一条链接的右键动作表**(2026-11-24)—— 行内 markdown 链接与出处引用 chip
 * 共用同一份判词(`content/link-open` 的 `linkActions`),这里只是把它画成菜单。
 *
 * 三行:在内置浏览器打开 ▷ 在默认浏览器打开 ▷ 复制链接。前两行点完就关;
 * 复制那一行**不关**,自己换成「已复制 / 没能复制」,过 `COPY_FEEDBACK_MS`
 * 换回来(08-31 拍板:复制走就地反馈,零 Toast)。
 *
 * 出处引用那一头走的是**通用**的那一格(`ReferenceKind.actions` + `ReferenceChip`),
 * 不 import 这只文件:chip 是读表画的,一只具体链接组件不该反过来认识 chip。
 */
export function LinkActionsMenu({
  href,
  x,
  y,
  onClose,
}: {
  href: string
  /** 光标那一点(视口坐标)。 */
  x: number
  y: number
  onClose(): void
}) {
  const t = useT()
  const [feedback, setFeedback] = useState<{ index: number; key: MessageKey } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  const failed = (): void =>
    // 与出处引用 chip 同一句 warn(不同的只是 source:这里不是某一枚引用)。
    void notify({ level: 'warn', source: 'chat.link', title: t('chat.ref.openLinkFailed') })

  const actions = linkActions(href)

  return (
    <Menu x={x} y={y} onClose={onClose}>
      {actions.map((action, index) => {
        const shown = feedback?.index === index ? feedback : null
        return (
          <MenuItem
            key={action.id}
            testId={`link-action-${action.id}`}
            icon={action.icon}
            iconBox
            iconTone={action.iconTone}
            onClick={() => {
              /*
               * 复制那一行不关菜单、就地反馈;开浏览器那两行先关菜单,再开
               * (开浏览器那一下可能把焦点带走,菜单不该留在屏幕上等它)。
               */
              if (action.feedback) {
                const keys = action.feedback
                void Promise.resolve(action.open())
                  .then((ok) => {
                    setFeedback({ index, key: ok ? keys.done : keys.failed })
                  })
                  .catch(() => {
                    setFeedback({ index, key: keys.failed })
                  })
                  .finally(() => {
                    clearTimeout(timer.current)
                    timer.current = setTimeout(() => setFeedback(null), COPY_FEEDBACK_MS)
                  })
                return
              }
              onClose()
              void action
                .open()
                .then((ok) => {
                  if (!ok) failed()
                })
                .catch(() => failed())
            }}
          >
            {shown ? t(shown.key) : t(action.labelKey)}
          </MenuItem>
        )
      })}
    </Menu>
  )
}
