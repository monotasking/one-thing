import { afterEach, describe, expect, it } from 'vitest'
import { composerDraftKeys, resetComposerDrafts, saveComposerDraft } from '../../composer/drafts'
import { contentKindOf } from '../../workbench/kinds'
import { NEW_SESSION_KEY, SESSION_KIND, sessionRefOf } from '../session-ref'
import '../kinds'

describe('会话那一种:关掉 = 丢掉它那份稿(空白页例外)', () => {
  afterEach(() => resetComposerDrafts())

  it('绑了会话的那一格:按会话 id 丢', () => {
    saveComposerDraft('s-1', { html: '<p>还没发的话</p>', attachments: [], attOpen: false })
    contentKindOf(SESSION_KIND)?.dispose?.(sessionRefOf('s-1'))
    expect(composerDraftKeys()).not.toContain('s-1')
  })

  it('还没绑会话的那一格(保留键 `new`):**不收** —— 空白页不落库,草稿活着等人回来(2026-12-25 用户裁定)', () => {
    saveComposerDraft('', { html: '<p>首开就打的字</p>', attachments: [], attOpen: false })
    expect(composerDraftKeys()).toContain('')
    contentKindOf(SESSION_KIND)?.dispose?.({ kind: SESSION_KIND, key: NEW_SESSION_KEY })
    expect(composerDraftKeys()).toContain('')
  })
})
