import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  composerDraftKeys,
  configureDraftRevoke,
  dropComposerDraft,
  EMPTY_DRAFT,
  handOverComposerDraft,
  hasComposerDraft,
  readComposerDraft,
  resetComposerDrafts,
  saveComposerDraft,
  saveComposerDraftText,
} from './drafts'
import type { Attachment } from './types'

/**
 * **一条会话一份草稿**那张表的规格(W7-t / B2)。
 *
 * 判词整段在 `composer/drafts.ts` 文件头上,这里只钉它的四条行为:
 *  · 按 `sessionId` 分家 —— 存 A 读 A,一格不串;
 *  · **空稿等于删掉**(表里不留空壳);
 *  · 丢一份稿 = 销掉挂在它上面那些附件的对象 URL,而**销那一句是注入的**
 *    (「谁造谁销」:URL 是 `composer/store` 造的);
 *  · `''` 是一格**合法的键**(首开草稿态那些字要留得住),不是「缺席」。
 *
 * 编排那一半(切会话时先存旧的再铺新的)在 `components/Composer.test.tsx` 里,
 * 那是它真正的落点 —— 这一层只管表本身。
 */

const att = (url: string): Attachment => ({ id: url, name: url, url })

/** 被销掉的那些 URL(按销的次序)。 */
let revoked: string[] = []

beforeEach(() => {
  revoked = []
  configureDraftRevoke((atts) => {
    for (const a of atts) if (a.url) revoked.push(a.url)
  })
  resetComposerDrafts()
  revoked = []
})

afterEach(() => {
  resetComposerDrafts()
})

describe('草稿表:按会话分家', () => {
  it('存 A 读 A,存 B 读 B,一格不串', () => {
    saveComposerDraft('A', { html: '<b>甲</b>', attachments: [], attOpen: false })
    saveComposerDraft('B', { html: '乙', attachments: [], attOpen: true })
    expect(readComposerDraft('A').html).toBe('<b>甲</b>')
    expect(readComposerDraft('B').html).toBe('乙')
    expect(readComposerDraft('B').attOpen).toBe(true)
    expect(composerDraftKeys()).toEqual(['A', 'B'])
  })

  it('没存过的会话读到一份空稿(调用方不必判 undefined)', () => {
    expect(readComposerDraft('从来没有过')).toBe(EMPTY_DRAFT)
    expect(readComposerDraft('从来没有过').html).toBe('')
  })

  /**
   * `''` = 「还没绑会话」那一态。它照样是一格合法的键 —— 首开草稿态里打的那些字
   * 要留得住(建会话是那之后才发生的事)。
   * **反证**:把 `saveComposerDraft` 里换成 `if (!sessionId) return` → 这一条当场红。
   */
  it('空串是一格合法的键(首开草稿态那些字要留得住)', () => {
    saveComposerDraft('', { html: '还没建会话就打的字', attachments: [], attOpen: false })
    expect(readComposerDraft('').html).toBe('还没建会话就打的字')
    expect(composerDraftKeys()).toEqual([''])
  })
})

describe('草稿表:新建会话那一次交接', () => {
  /**
   * 保留键那一格(`''`)绑成真会话时,输入面板会重挂一次。旧面板卸载时存的那份稿
   * 必须落到真 id 上,不能当场变空 —— 用户报的「新建会话后,之前的数据变为空数据」。
   */
  it('旧面板卸载存稿 → 改投到真 id;源格不留陈稿', () => {
    saveComposerDraftText('', '<b>刚打的字</b>')
    handOverComposerDraft('', 's1')
    saveComposerDraft('', { html: '<b>刚打的字</b>', attachments: [att('blob:x')], attOpen: true })

    expect(readComposerDraft('s1').html).toBe('<b>刚打的字</b>')
    expect(readComposerDraft('s1').attachments).toHaveLength(1)
    expect(readComposerDraft('s1').attOpen).toBe(true)
    expect(composerDraftKeys()).toEqual(['s1'])
    expect(hasComposerDraft('')).toBe(false)
  })

  it('交接之后、旧面板还没卸载时,最后几下输入也落到真 id 上', () => {
    handOverComposerDraft('', 's1')
    saveComposerDraftText('', '最后一下')
    expect(hasComposerDraft('s1')).toBe(true)
    expect(hasComposerDraft('')).toBe(false)
  })

  it('交接时稿已经空了:源格与目标格都不留空壳', () => {
    saveComposerDraftText('', '打完又清掉')
    handOverComposerDraft('', 's1')
    saveComposerDraft('', EMPTY_DRAFT)
    expect(composerDraftKeys()).toEqual([])
    expect(hasComposerDraft('')).toBe(false)
    expect(hasComposerDraft('s1')).toBe(false)
  })
})

describe('草稿表:空稿等于删掉', () => {
  it('打完字又清空 → 表里不留一具空壳', () => {
    saveComposerDraft('A', { html: '甲', attachments: [], attOpen: false })
    expect(composerDraftKeys()).toEqual(['A'])
    saveComposerDraft('A', { html: '   ', attachments: [], attOpen: false })
    expect(composerDraftKeys()).toEqual([])
  })

  /**
   * 「空」只看**字与附件**,不看摞开着没有:一格空稿加一个展开着的空摞仍旧是空稿。
   * **反证**:把 `isEmpty` 里加上 `&& !draft.attOpen` → 这一条当场红。
   */
  it('只有附件、没有字 → 不是空稿(附件也是没发出去的东西)', () => {
    saveComposerDraft('A', { html: '', attachments: [att('blob:1')], attOpen: true })
    expect(composerDraftKeys()).toEqual(['A'])
  })
})

describe('草稿表:谁造谁销', () => {
  it('丢一份稿 → 挂在它上面的对象 URL 跟着销', () => {
    saveComposerDraft('A', {
      html: '甲',
      attachments: [att('blob:1'), att('blob:2')],
      attOpen: false,
    })
    dropComposerDraft('A')
    expect(revoked).toEqual(['blob:1', 'blob:2'])
    expect(composerDraftKeys()).toEqual([])
  })

  it('被空稿顶掉的那一份也销(空稿等于删掉,走的是同一只口)', () => {
    saveComposerDraft('A', { html: '甲', attachments: [att('blob:3')], attOpen: false })
    saveComposerDraft('A', { html: '', attachments: [], attOpen: false })
    expect(revoked).toEqual(['blob:3'])
  })

  /**
   * 整台壳重置(`resetComposerStore`)要把各条会话那几份稿一起收掉 —— 不然重置完
   * 屏幕是干净的,一切回上一条会话稿又冒出来了。
   * **反证**:把 `resetComposerStore` 里那句 `resetComposerDrafts()` 删掉 →
   * `store.test` 那边看不出来,而这一条读的是同一只口。
   */
  it('整张表清空:每一份都走同一只丢弃口(URL 一个不漏)', () => {
    saveComposerDraft('A', { html: '甲', attachments: [att('blob:a')], attOpen: false })
    saveComposerDraft('B', { html: '乙', attachments: [att('blob:b')], attOpen: false })
    resetComposerDrafts()
    expect(revoked.sort()).toEqual(['blob:a', 'blob:b'])
    expect(composerDraftKeys()).toEqual([])
  })
})

/**
 * **热更 / 整页重载那一层**(2026-11-27 用户报障「热更新的时候文本框的输入老是没」)。
 *
 * 病根不是「存稿那两条边写错了」,而是它们只在**组件被正常拆掉**时跑:改了任何一只
 * 非组件模块,vite 整页 reload,React 一帧卸载都不跑。判词整段在 `drafts.ts` 文件头。
 *
 * 这里钉三件事:写口落盘、清空空掉盘上那份、重载(重新 import = 新一任模块)之后
 * `hydrate()` 把字铺回来。
 */
describe('草稿表:落盘(热更 / 整页重载)', () => {
  const KEY = 'onething.composer-drafts'
  const onDisk = (): unknown => JSON.parse(sessionStorage.getItem(KEY) ?? 'null')

  it('「框里此刻那行字」写进去就落盘,重载之后读得回来', async () => {
    saveComposerDraftText('A', '<b>甲</b>')
    expect(onDisk()).toEqual({ v: 1, drafts: { A: '<b>甲</b>' } })

    /* 重新 import = 新一任模块实例:它初始化时 `hydrate()` 把盘上那份铺回表里,
     * 正是整页 reload 之后发生的那件事。 */
    vi.resetModules()
    const fresh = await import('./drafts')
    expect(fresh.readComposerDraft('A').html).toBe('<b>甲</b>')
    /* 附件不在落盘那一格里(对象 URL 出不了这扇窗)—— 救回来的是一份没有附件的稿。 */
    expect(fresh.readComposerDraft('A').attachments).toEqual([])
    fresh.resetComposerDrafts()
  })

  it('清空之后盘上那份也消失(不然重载会把已经清掉的稿又冒出来)', () => {
    saveComposerDraft('A', { html: '甲', attachments: [att('blob:1')], attOpen: false })
    saveComposerDraftText('A', '')
    expect(onDisk()).toBeNull()
  })

  /**
   * 两个写口共用一个键,而「框里此刻那行字」**更新**:整份稿停在最后一次卸载那一拍,
   * 比它旧。
   * **反证**:`persist()` 里把 `LIVE` 那一支去掉 → 这一条读到的是「旧」。
   */
  it('整份稿与「此刻那行字」并存时,以此刻那行字为准', () => {
    saveComposerDraft('A', { html: '旧', attachments: [], attOpen: false })
    saveComposerDraftText('A', '新')
    expect(onDisk()).toEqual({ v: 1, drafts: { A: '新' } })
  })

  /**
   * `hasComposerDraft` 从前问不到「刚打完、一次都还没卸载过」的那些字 —— 留账在
   * `drafts.ts` 那一口上。落盘那一层顺手把它补上了。
   */
  it('刚打完、还没卸载过的字也算一份稿', () => {
    expect(hasComposerDraft('A')).toBe(false)
    saveComposerDraftText('A', '还没发出去的一句')
    expect(hasComposerDraft('A')).toBe(true)
    saveComposerDraftText('A', '')
    expect(hasComposerDraft('A')).toBe(false)
  })

  it('整张表清空时盘上那份一起擦掉(重置之后重载不许再把稿冒出来)', () => {
    saveComposerDraftText('A', '甲')
    resetComposerDrafts()
    expect(onDisk()).toBeNull()
  })
})
