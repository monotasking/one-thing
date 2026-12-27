import { selectCurrentRunning, useChatSourceOf } from '../../data/chat-source'
import { useT } from '../../i18n'
import { Button } from '../../ui/Button'
import { HelpTip } from '../../ui/HelpTip'
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '../../ui/Item'
import s from './OldVersionBar.module.css'

export function OldVersionBar({ sessionId }: { sessionId: string }) {
  const t = useT()
  const branchId = useChatSourceOf(sessionId, (st) => st.oldVersion?.branchId)
  const running = useChatSourceOf(sessionId, selectCurrentRunning)
  const restoring = useChatSourceOf(sessionId, (st) => st.restoring !== undefined)
  const backToCurrent = useChatSourceOf(sessionId, (st) => st.backToCurrent)
  const restore = useChatSourceOf(sessionId, (st) => st.restoreBranch)
  if (branchId === undefined) return null
  return (
    <div className={s.wrap} data-composer-rest="" data-testid="old-version-bar">
      <Item variant="outline" size="sm" className={s.bar} role="status">
        <ItemContent className={s.words}>
          <ItemTitle>
            {t('chat.version.viewing')}
            <HelpTip content={t('chat.version.help')} />
          </ItemTitle>
          {running && <ItemDescription>{t('chat.version.running')}</ItemDescription>}
        </ItemContent>
        <ItemActions data-old-version-actions="">
          <Button variant="outline" size="sm" disabled={running || restoring} aria-busy={restoring || undefined} onClick={() => void restore?.(branchId)}>
            {t('chat.version.restore')}
          </Button>
          <Button variant="primary" size="sm" disabled={restoring} onClick={() => backToCurrent?.()}>
            {t('chat.version.back')}
          </Button>
        </ItemActions>
      </Item>
    </div>
  )
}
