import type { ReactNode } from 'react'
import type { MusicRadioState, MusicRuntimeState } from '@shared/ipc/music'
import { CircleUserRound, Disc3, Radio, Search } from '../../components/icons'
import type { LucideIcon } from '../../components/icons'
import type { MusicNowPlayingView, MusicProgrammeView } from '../../data/music-source'
import type { MessageKey } from '../../i18n'
import { AccountSection } from './AccountSection'
import type { HostTalk } from './useHostTalk'
import { RadioSection } from './RadioSection'
import { RecordDeck } from './RecordDeck'
import type { RecordDeckProps } from './RecordDeck'
import { SearchSection } from './SearchSection'
import { MUSIC_ACCOUNT_SECTION, MUSIC_DEFAULT_SECTION_ID, MUSIC_RADIO_SECTION, MUSIC_SEARCH_SECTION } from './section-ids'
import type { MusicStatus } from './status'


export interface MusicSectionContext {
  runtime?: MusicRuntimeState
  brief?: MusicRadioState
  programme?: MusicProgrammeView
  nowPlaying?: MusicNowPlayingView
  position?: number
  radioOn: boolean
  loggedIn: boolean
  status: MusicStatus
  talk: HostTalk
  navigate: (sectionId: string) => void
  active: boolean
  deck: RecordDeckProps
}

export interface MusicSectionSpec {
  id: string
  labelKey: MessageKey
  icon: LucideIcon
  nav: boolean
  requiresLogin: boolean
  hostsSetup?: boolean
  layout: 'fill' | 'page'
  render: (ctx: MusicSectionContext) => ReactNode
}

export const MUSIC_SECTIONS: readonly MusicSectionSpec[] = [
  {
    id: MUSIC_DEFAULT_SECTION_ID,
    labelKey: 'music.section.now',
    icon: Disc3,
    layout: 'fill',
    nav: true,
    requiresLogin: true,
    render: (ctx) => <RecordDeck {...ctx.deck} active={ctx.active} />,
  },
  {
    id: MUSIC_RADIO_SECTION,
    labelKey: 'music.section.radio',
    icon: Radio,
    layout: 'page',
    nav: true,
    requiresLogin: true,
    render: (ctx) => <RadioSection ctx={ctx} />,
  },
  {
    id: MUSIC_SEARCH_SECTION,
    labelKey: 'music.section.search',
    icon: Search,
    layout: 'page',
    nav: true,
    requiresLogin: true,
    render: (ctx) => <SearchSection radioOn={ctx.radioOn} navigate={ctx.navigate} />,
  },
  {
    id: MUSIC_ACCOUNT_SECTION,
    labelKey: 'music.section.account',
    icon: CircleUserRound,
    layout: 'page',
    nav: false,
    requiresLogin: false,
    hostsSetup: true,
    render: (ctx) => <AccountSection runtime={ctx.runtime} navigate={ctx.navigate} />,
  },
]

export const MUSIC_DEFAULT_SECTION = MUSIC_SECTIONS.find((row) => row.nav)?.id ?? MUSIC_SECTIONS[0].id

export const MUSIC_SETUP_SECTION = MUSIC_SECTIONS.find((row) => row.hostsSetup)?.id ?? MUSIC_DEFAULT_SECTION

export function findMusicSection(id: string): MusicSectionSpec | undefined {
  return MUSIC_SECTIONS.find((row) => row.id === id)
}
