import { sessionRefOf } from '../../content/session-ref'
import { sessionTitleOf } from './session-title'
import { pickDirectoryNative, type PickDirectoryOutcome } from '../../data/dialog-port'
import type { SessionSidebarBackend, SidebarCard, SidebarOutcome } from '../../data/sessions-sidebar'
import { t as translate, type MessageKey, type TFn } from '../../i18n'
import { notify as pushNotify, type NotifyDraft } from '../../services/notify'
import { announce as liveAnnounce } from '../../ui/a11y/live-region'
import { useWorkbenchStore } from '../../workbench/store'
import { dirHeadId, PROJECTS_HEAD_ID } from '../sidebar-model'
import { sidebarErrorText } from '../sidebar-errors'
import { useSessionSidebarUi } from '../sidebar-store'
import { useExposeStore, type NewSessionOptions } from '../store'

/**
 * **新会话列表上的每一个动作**(S4-b 笔 5;10-25 方案一加「在某目录开项目」):置顶、改名、换工作目录、归档、删、
 * 新建(聊天 / 编程会话 / 项目)、加目录、移除目录。
 *
 * 一处编排:调数据层的写(失败是返回值)→ 成了的那一下有的要播一句(置顶 / 归档,屏幕上看得出来的就不播)→
 * 没成就弹一条通知,正文按 `sidebar-errors.ts` 那张表转人话(表里没有的退回后端原话)。新建会话不在这里重写:
 * 它走旧壳那唯一的建会话编排点 `expose/store.newSession`(占位、兑现预选模型、落焦都在那里),这里只说
 * 「建在哪个目录」,建成之后让目录清单重拉一次(那一组照它原来的收展状态:收着的组不撑开,新会话由列表的
 * live 规则摊出来 —— 2026-11-14 用户:「新建会话的时候不用展开 group」)。
 *
 * 环境(数据层、通知、播报、进会话、建会话、挑目录)由调用方交进来,缺省是真的那一套;单测换成假的 ——
 * 「点了之后数据怎么走」整条在这里测得到,不用起一棵组件树。
 */

export interface SidebarActionEnv {
  readonly t: TFn
  readonly notify: (draft: NotifyDraft) => void
  readonly announce: (text: string) => void
  readonly newSession: (workdir: string | null, options?: NewSessionOptions) => Promise<string | undefined>
  /** 删之前先把这条会话从开着它的格子里摘掉(判词在 `expose/store.deleteSession` 上)。 */
  readonly closeSession: (sessionId: string) => void
  readonly pickDirectory: (title: string) => Promise<PickDirectoryOutcome>
}

const DEFAULT_ENV: SidebarActionEnv = {
  t: translate,
  notify: (draft) => {
    pushNotify(draft)
  },
  announce: liveAnnounce,
  newSession: (workdir, options) => useExposeStore.getState().newSession(workdir, options),
  closeSession: (sessionId) => {
    useWorkbenchStore.getState().closeRef(sessionRefOf(sessionId))
  },
  pickDirectory: (title) => pickDirectoryNative({ title }),
}

export interface SidebarActions {
  togglePin: (card: SidebarCard) => Promise<void>
  rename: (card: SidebarCard, title: string) => Promise<void>
  archive: (card: SidebarCard) => Promise<void>
  remove: (card: SidebarCard) => Promise<void>
  changeWorkdir: (card: SidebarCard, workdir: string) => Promise<boolean>
  newChat: () => Promise<void>
  newCodingIn: (dir: string) => Promise<void>
  /** 在这个目录里开一个项目(项目会话;它在列表最上面那一节,不进目录组)。 */
  newProjectIn: (dir: string) => Promise<void>
  addDir: (spaceId: string, path: string) => Promise<boolean>
  /** 系统选目录对话框 → 加进清单。没挑(取消 / 这台客户端没有对话框)什么都不做。 */
  pickAndAddDir: (spaceId: string) => Promise<void>
  removeDir: (spaceId: string, path: string) => Promise<void>
}

/** 一个动作的名字(失败通知的标题按它取)。 */
type ActionName = 'pin' | 'rename' | 'archive' | 'remove' | 'workdir' | 'addDir' | 'removeDir'

const FAILED_TITLE: Readonly<Record<ActionName, MessageKey>> = {
  pin: 'sessionSidebar.failed.pin',
  rename: 'sessionSidebar.failed.rename',
  archive: 'sessionSidebar.failed.archive',
  remove: 'sessionSidebar.failed.remove',
  workdir: 'sessionSidebar.failed.workdir',
  addDir: 'sessionSidebar.failed.addDir',
  removeDir: 'sessionSidebar.failed.removeDir',
}

const nameOf = (card: SidebarCard, t: TFn) => sessionTitleOf(card, t)

export function createSidebarActions(backend: SessionSidebarBackend, env: SidebarActionEnv = DEFAULT_ENV): SidebarActions {
  const { t } = env
  /** 没成就弹一条(error 档不自动消失,人回头还看得见);成了答 true。 */
  const settle = (action: ActionName, outcome: SidebarOutcome): boolean => {
    if (outcome.ok) return true
    env.notify({
      level: 'error',
      source: 'session.sidebar',
      title: t(FAILED_TITLE[action]),
      body: sidebarErrorText(outcome, t),
      detail: outcome.message,
    })
    return false
  }
  /** 一组展开,并在下一次投影时滚进视野(加目录 / 换工作目录之后;**新建会话不走它**)。 */
  const reveal = (dir: string) => useSessionSidebarUi.getState().setCollapsed(dirHeadId(dir), false)

  return {
    togglePin: async (card) => {
      const pinned = !card.pinned
      if (!settle('pin', await backend.setPinned(card.id, pinned))) return
      env.announce(t(pinned ? 'expose.pinnedAnnounce' : 'expose.unpinnedAnnounce', { name: nameOf(card, t) }))
    },
    rename: async (card, title) => {
      const next = title.trim()
      // 空的、没变的都不发:前者后端答 TITLE_EMPTY(而人只是按了一下回车),后者什么都不该发生。
      if (!next || next === card.title) return
      settle('rename', await backend.rename(card.id, next))
    },
    archive: async (card) => {
      if (!settle('archive', await backend.setArchived(card.id, true))) return
      useSessionSidebarUi.getState().forgetOpen(card.id)
      env.announce(t('sessionSidebar.archivedAnnounce', { name: nameOf(card, t) }))
    },
    remove: async (card) => {
      env.closeSession(card.id)
      if (!settle('remove', await backend.remove(card.id))) return
      useSessionSidebarUi.getState().forgetOpen(card.id)
    },
    changeWorkdir: async (card, workdir) => {
      const ok = settle('workdir', await backend.setWorkdir(card.id, workdir))
      if (ok) reveal(workdir)
      return ok
    },
    newChat: async () => {
      await env.newSession(null)
    },
    newCodingIn: async (dir) => {
      /*
       * **不展开那一组**(2026-11-14 用户:「新建会话的时候不用展开 group」)。
       * 新建出来的那条由收起组自己的粘住规则留在组里(「收起期间新建的会话」,见 `SectionWindow`),
       * 于是按一下新建不会把人已经收好的列表整组撑开;目录确实不在清单上时,那一组由下面那一发重拉带出来。
       */
      const id = await env.newSession(dir)
      // 建在一个清单里还没有的目录(「其他位置…」)时,那一组要等清单重拉才出现。
      if (id) backend.refreshDirs()
    },
    newProjectIn: async (dir) => {
      useSessionSidebarUi.getState().setCollapsed(PROJECTS_HEAD_ID, false)
      const id = await env.newSession(dir, { sessionKind: 'project' })
      if (id) backend.refreshDirs()
    },
    addDir: async (spaceId, path) => {
      const ok = settle('addDir', await backend.addDir(spaceId, path))
      if (ok) reveal(path)
      return ok
    },
    pickAndAddDir: async (spaceId) => {
      const picked = await env.pickDirectory(t('sessionSidebar.addDirTitle'))
      if (picked.kind !== 'picked') return
      const ok = settle('addDir', await backend.addDir(spaceId, picked.path))
      if (ok) reveal(picked.path)
    },
    removeDir: async (spaceId, path) => {
      settle('removeDir', await backend.removeDir(spaceId, path))
    },
  }
}
