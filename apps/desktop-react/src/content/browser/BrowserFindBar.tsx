import { ChevronDown, ChevronUp, Search, X } from '../../components/icons'
import { IconButton } from '../../ui/IconButton'
import { Input } from '../../ui/Input'
import { useT } from '../../i18n'
import {
  browserFindNext,
  browserFindPrevious,
  setBrowserFindQuery,
  type BrowserFindState,
} from '../../data/browser-find'
import { findReadout } from '../find-readout'
import s from './BrowserFindBar.module.css'

export function BrowserFindBar({
  tabId,
  find,
  onClose,
  inputRef,
}: {
  tabId: string
  find: BrowserFindState
  onClose: () => void
  inputRef: (el: HTMLInputElement | null) => void
}) {
  const t = useT()
  const readout = findReadout({ query: find.query, ordinal: find.active, total: find.total })

  return (
    <div className={s.find} data-testid="browser-find">
      <Input
        ref={inputRef}
        value={find.query}
        onValueChange={(next) => setBrowserFindQuery(tabId, next)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            if (e.shiftKey) browserFindPrevious(tabId)
            else browserFindNext(tabId)
            return
          }
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            onClose()
          }
        }}
        size="sm"
        prefix={<Search className={s.findIcon} strokeWidth={1.75} aria-hidden="true" />}
        aria-label={t('browser.find')}
        placeholder={t('browser.findPlaceholder')}
        className={s.findInput}
      />
      
      {readout !== null && (
        <span className={s.findCount} data-testid="browser-find-count" aria-live="polite">
          {readout}
        </span>
      )}
      <IconButton
        icon={ChevronUp}
        label={t('browser.findPrev')}
        size="xs"
        disabled={!find.query}
        onClick={() => browserFindPrevious(tabId)}
        testId="browser-find-prev"
      />
      <IconButton
        icon={ChevronDown}
        label={t('browser.findNext')}
        size="xs"
        disabled={!find.query}
        onClick={() => browserFindNext(tabId)}
        testId="browser-find-next"
      />
      <IconButton
        icon={X}
        label={t('browser.findClose')}
        size="xs"
        onClick={onClose}
        testId="browser-find-close"
      />
    </div>
  )
}
