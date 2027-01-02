import type { TFn } from '../../i18n'
import type { SidebarCard } from '../../data/sessions-sidebar'

type TitledCard = Pick<SidebarCard, 'title' | 'lastUserMessageAt'>

const hasTitle = (title: string | null | undefined): title is string => Boolean(title?.trim())

export function isTitlePending({ title, lastUserMessageAt }: TitledCard): boolean {
  return !hasTitle(title) && lastUserMessageAt != null
}

export function sessionTitleOf(card: TitledCard, t: TFn): string {
  if (hasTitle(card.title)) return card.title
  return t(isTitlePending(card) ? 'session.this' : 'topbar.newSession')
}

export function threadTitleOf(title: string | null | undefined, ordinal: number | null | undefined, t: TFn): string {
  if (hasTitle(title)) return title
  return ordinal ? `T${ordinal}` : t('session.this')
}
