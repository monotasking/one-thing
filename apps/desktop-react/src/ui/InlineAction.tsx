import { forwardRef } from 'react'
import type { HTMLAttributes, KeyboardEvent, MouseEvent } from 'react'

export type InlineActionProps = Omit<HTMLAttributes<HTMLSpanElement>, 'role' | 'tabIndex'>

const isSelectingText = (): boolean => window.getSelection()?.isCollapsed === false

export const InlineAction = forwardRef<HTMLSpanElement, InlineActionProps>(function InlineAction(
  { onClick, onKeyDown, ...rest },
  ref,
) {
  const click = (event: MouseEvent<HTMLSpanElement>): void => {
    if (event.detail > 0 && isSelectingText()) return
    onClick?.(event)
  }
  const press = (event: KeyboardEvent<HTMLSpanElement>): void => {
    onKeyDown?.(event)
    if (event.defaultPrevented || event.target !== event.currentTarget) return
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    if (!event.repeat) event.currentTarget.click()
  }
  return <span ref={ref} {...rest} role="button" tabIndex={0} onClick={click} onKeyDown={press} />
})
