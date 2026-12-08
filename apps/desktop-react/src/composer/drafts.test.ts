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


const att = (url: string): Attachment => ({ id: url, name: url, url })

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

  it('空串是一格合法的键(首开草稿态那些字要留得住)', () => {
    saveComposerDraft('', { html: '还没建会话就打的字', attachments: [], attOpen: false })
    expect(readComposerDraft('').html).toBe('还没建会话就打的字')
    expect(composerDraftKeys()).toEqual([''])
  })
})

describe('草稿表:新建会话那一次交接', () => {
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

  it('整张表清空:每一份都走同一只丢弃口(URL 一个不漏)', () => {
    saveComposerDraft('A', { html: '甲', attachments: [att('blob:a')], attOpen: false })
    saveComposerDraft('B', { html: '乙', attachments: [att('blob:b')], attOpen: false })
    resetComposerDrafts()
    expect(revoked.sort()).toEqual(['blob:a', 'blob:b'])
    expect(composerDraftKeys()).toEqual([])
  })
})

describe('草稿表:落盘(热更 / 整页重载)', () => {
  const KEY = 'onething.composer-drafts'
  const onDisk = (): unknown => JSON.parse(sessionStorage.getItem(KEY) ?? 'null')

  it('「框里此刻那行字」写进去就落盘,重载之后读得回来', async () => {
    saveComposerDraftText('A', '<b>甲</b>')
    expect(onDisk()).toEqual({ v: 1, drafts: { A: '<b>甲</b>' } })

    vi.resetModules()
    const fresh = await import('./drafts')
    expect(fresh.readComposerDraft('A').html).toBe('<b>甲</b>')
    expect(fresh.readComposerDraft('A').attachments).toEqual([])
    fresh.resetComposerDrafts()
  })

  it('清空之后盘上那份也消失(不然重载会把已经清掉的稿又冒出来)', () => {
    saveComposerDraft('A', { html: '甲', attachments: [att('blob:1')], attOpen: false })
    saveComposerDraftText('A', '')
    expect(onDisk()).toBeNull()
  })

  it('整份稿与「此刻那行字」并存时,以此刻那行字为准', () => {
    saveComposerDraft('A', { html: '旧', attachments: [], attOpen: false })
    saveComposerDraftText('A', '新')
    expect(onDisk()).toEqual({ v: 1, drafts: { A: '新' } })
  })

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
