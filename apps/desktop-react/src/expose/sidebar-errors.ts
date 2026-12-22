import type { MessageKey, TFn } from '../i18n'

/**
 * **新会话列表里写失败时说的话**(S4-b 笔 5):后端的错误码 → 一句人话,中英两份在 i18n 里。**只有这一张表**:
 * 改名、置顶、归档、删、换目录、加目录、移除目录、建会话,失败了都经这里转;表里没有的码(以及连不上这种
 * 没有码的)退回后端原话,不编。
 *
 * 码的来历在契约的 `errors` 表里(`packages/contract/session.ts` / `workspace.ts`),这里只收用户在列表上
 * 点得出来的那几种。
 */
export const SIDEBAR_ERROR_KEYS: Readonly<Record<string, MessageKey>> = {
  // 目录(加目录、新编程会话选的目录、换工作目录)。
  DIR_NOT_ABSOLUTE: 'sessionSidebar.error.dirNotAbsolute',
  WORKDIR_NOT_ABSOLUTE: 'sessionSidebar.error.dirNotAbsolute',
  DIR_NOT_FOUND: 'sessionSidebar.error.dirNotFound',
  WORKDIR_NOT_FOUND: 'sessionSidebar.error.dirNotFound',
  DIR_SENSITIVE: 'sessionSidebar.error.dirSensitive',
  // 会话。
  SESSION_NOT_FOUND: 'sessionSidebar.error.sessionNotFound',
  SESSION_RUNNING: 'sessionSidebar.error.sessionRunning',
  SESSION_HAS_CHILDREN: 'sessionSidebar.error.sessionHasChildren',
  WORKDIR_FOLLOWS_PROJECT: 'sessionSidebar.error.workdirFollowsProject',
  CHAT_WITH_WORKDIR: 'sessionSidebar.error.chatWithWorkdir',
  TITLE_EMPTY: 'sessionSidebar.error.titleEmpty',
  APPROVAL_CHANGED: 'threadRefs.approvalChanged',
  // 空间。
  SPACE_NOT_FOUND: 'sessionSidebar.error.spaceNotFound',
  SPACE_DELETING: 'sessionSidebar.error.spaceDeleting',
}

/** 一次失败的那句人话:码在表里就说表里那句,否则后端原话。 */
export function sidebarErrorText(failure: { readonly code: string | null; readonly message: string }, t: TFn): string {
  const key = failure.code === null ? undefined : SIDEBAR_ERROR_KEYS[failure.code]
  return key ? t(key) : failure.message
}
