import { describe, expect, it } from 'vitest'
import type { Logger } from '@onething/backend-next/logging'
import { noopLogger } from '@onething/backend-next/logging'
import { Picker, type ReadingPack } from '../pick-picker.js'

const TOY_READINGS: Readonly<Record<string, readonly string[]>> = {
  文: ['wen'], 件: ['jian'], 本: ['ben'], 行: ['xing', 'hang', 'heng'], 银: ['yin'], 走: ['zou'],
  中: ['zhong'], 国: ['guo'], 这: ['zhe'], 还: ['hai', 'huan'], 个: ['ge'], 我: ['wo'], 饿: ['e'], 你: ['ni'],
  觉: ['jue', 'jiao'], 得: ['de', 'dei'], 西: ['xi'], 安: ['an'], 先: ['xian'],
}

const toyPack: ReadingPack = { id: 'toy', readings: (char) => TOY_READINGS[char] ?? [] }

const HANGUL_FINAL_AS_INITIAL: Readonly<Record<number, number>> = { 1: 0, 2: 1, 4: 2, 7: 3, 8: 5, 16: 6, 17: 7, 19: 9, 20: 10, 21: 11, 22: 12, 23: 14, 24: 15, 25: 16, 26: 17, 27: 18 }

const toyHangulPack: ReadingPack = {
  id: 'toy-hangul',
  readings: (char) => {
    const offset = (char.codePointAt(0) ?? 0) - 0xac00
    if (offset < 0 || offset > 11171) return []
    const initial = 0x1100 + Math.floor(offset / 588)
    const final = HANGUL_FINAL_AS_INITIAL[offset % 28]
    return [String.fromCodePoint(initial, 0x1161 + Math.floor((offset % 588) / 28), ...(final === undefined ? [] : [0x1100 + final])), String.fromCodePoint(initial)]
  },
}

function pickerWith(...packs: ReadingPack[]): Picker {
  const picker = new Picker({ log: noopLogger })
  for (const pack of packs) picker.registerReadingPack(pack, 'test')
  return picker
}

const picked = (picker: Picker, query: string, texts: readonly string[]): string[] => picker.match(query, texts).map((hit) => texts[hit.index])

const highlighted = (picker: Picker, query: string, text: string): string[] => (picker.match(query, [text])[0]?.ranges ?? []).map((range) => text.slice(range.start, range.end))

describe('子序列命中', () => {
  it('查询的每个字按顺序出现在候选里就算命中,中间可以隔字;顺序不对、字不够都不中', () => {
    const picker = pickerWith()
    expect(picked(picker, 'abc', ['a_b_c', 'xaybzc', 'abc', 'acb', 'ab', 'cba'])).toEqual(['abc', 'a_b_c', 'xaybzc'])
    expect(picker.match('abcd', ['abc'])).toEqual([])
  })

  it('大小写不分:查询与候选两边都转小写再比', () => {
    const picker = pickerWith()
    expect(picked(picker, 'ABC', ['abc'])).toEqual(['abc'])
    expect(picked(picker, 'abc', ['ABC', 'AbC'])).toEqual(['ABC', 'AbC'])
  })

  it('NFKC 归一:全角半角、兼容字、连字、半角片假名带浊点、分解形(macOS 文件名那种)都和归一后的一样比;位置标在原字上', () => {
    const picker = pickerWith()
    expect(picked(picker, 'ＡＢＣ', ['abc'])).toEqual(['abc'])
    expect(highlighted(picker, 'abc', 'ＡＢＣ')).toEqual(['ＡＢＣ'])
    expect(highlighted(picker, '1', 'x①')).toEqual(['①'])
    expect(highlighted(picker, '株式', '㍿テスト')).toEqual(['㍿'])
    expect(highlighted(picker, 'fi', 'ﬁle')).toEqual(['ﬁ'])
    expect(highlighted(picker, 'ガ', 'ｶﾞｷﾞ')).toEqual(['ｶﾞ'])
    expect(highlighted(picker, 'が', 'がな')).toEqual(['が'])
    const decomposedHangul = '한국'.normalize('NFD')
    expect(highlighted(picker, '국', decomposedHangul)).toEqual(['국'.normalize('NFD')])
  })

  it('空白把查询切成几段,每段都要命中、段与段之间不论先后;只有空白的查询答全部候选、按原顺序、没有位置', () => {
    const picker = pickerWith()
    expect(picked(picker, 'src main', ['src/main.ts', 'main/src.ts', 'src/lib.ts']).sort()).toEqual(['main/src.ts', 'src/main.ts'])
    expect(picked(picker, ' 　', ['b', 'a'])).toEqual(['b', 'a'])
    expect(picker.match('', ['b', 'a'])).toEqual([{ index: 0, tier: 'char', score: 0, ranges: [] }, { index: 1, tier: 'char', score: 0, ranges: [] }])
  })

  it('命中位置是原文的 UTF-16 下标、含头不含尾,挨着的合成一段;四字节的字占两格', () => {
    const picker = pickerWith()
    expect(picker.match('abd', ['xabcd'])[0].ranges).toEqual([{ start: 1, end: 3 }, { start: 4, end: 5 }])
    expect(picker.match('𠀀b', ['a𠀀b'])[0].ranges).toEqual([{ start: 1, end: 4 }])
  })

  it('很长的候选也照常挑,位置对', () => {
    const long = `${'x'.repeat(100_000)}abcdefghij`
    expect(pickerWith().match('abcdefghij', [long])[0].ranges).toEqual([{ start: 100_000, end: 100_010 }])
    expect(pickerWith().match('ab', ['ab'])[0].ranges).toEqual([{ start: 0, end: 2 }])
  })

  it('limit 只留排在最前的几条', () => {
    const picker = pickerWith()
    expect(picked(picker, 'a', ['xa', 'a', 'ya'])).toEqual(['a', 'xa', 'ya'])
    expect(picker.match('a', ['xa', 'a', 'ya'], { limit: 1 }).map((hit) => hit.index)).toEqual([1])
  })
})

describe('排序', () => {
  it('连续命中排在分散命中前,开头命中的分量也压不过连续:查「文件」时「整理文件」排在「文档里有个附件」前', () => {
    expect(picked(pickerWith(), 'abc', ['xaxbxcx', 'xabcx'])).toEqual(['xabcx', 'xaxbxcx'])
    expect(highlighted(pickerWith(), 'ab', 'axxab')).toEqual(['ab'])
    expect(picked(pickerWith(), '文件', ['文档里有个附件', '整理文件', '文件夹'])).toEqual(['文件夹', '整理文件', '文档里有个附件'])
  })

  it('词首与路径段首的命中排在词中命中前;开头的最前', () => {
    expect(picked(pickerWith(), 'main', ['domain.ts', 'src/main.ts', 'main.ts', 'my-main.ts'])).toEqual(['main.ts', 'src/main.ts', 'my-main.ts', 'domain.ts'])
    expect(picked(pickerWith(), 'fb', ['fooBar', 'fobar'])).toEqual(['fooBar', 'fobar'])
  })

  it('同分时命中靠前的排前,再同就短的排前,再同按原顺序', () => {
    expect(picked(pickerWith(), 'ab', ['xx ab', 'x ab'])).toEqual(['x ab', 'xx ab'])
    expect(picked(pickerWith(), 'ab', ['xx ab', 'ab xx'])).toEqual(['ab xx', 'xx ab'])
    expect(picked(pickerWith(), 'ab', ['ab.tsx', 'ab.ts'])).toEqual(['ab.ts', 'ab.tsx'])
    expect(picked(pickerWith(), 'ab', ['ab', 'AB'])).toEqual(['ab', 'AB'])
  })

  it('连续的一段排在词首分散的前面:foo 在 foobar 里胜过 f-o-o,两个字之间隔了空格不如挨着', () => {
    expect(picked(pickerWith(), 'foo', ['f-o-o', 'foobar'])).toEqual(['foobar', 'f-o-o'])
    expect(picked(pickerWith(toyPack), 'wenjian', ['文 件', '文件'])).toEqual(['文件', '文 件'])
  })
})

describe('读法包', () => {
  it('首字母、全拼、没打完的一截、字与读法混打都命中;位置标在原字上', () => {
    const picker = pickerWith(toyPack)
    for (const query of ['wj', 'wenjian', 'wenj', 'wjian', '文j', 'wen件', 'wenji']) expect(highlighted(picker, query, '旧文件')).toEqual(['文件'])
    expect(picker.match('wj', ['文件'])[0].tier).toBe('initial')
    expect(picker.match('wenjian', ['文件'])[0].tier).toBe('reading')
    expect(picker.match('wen件', ['文件'])[0].tier).toBe('reading')
    expect(picker.match('文j', ['文件'])[0].tier).toBe('initial')
    expect(picker.match('文件', ['文件'])[0].tier).toBe('char')
  })

  it('读法里只能从头接着打,不能跳字母、不能从中间起:enjian、wnj、ej、nj 都不中', () => {
    const picker = pickerWith(toyPack)
    expect(picker.match('enjian', ['文件'])).toEqual([])
    expect(picker.match('wnj', ['文件'])).toEqual([])
    expect(picker.match('ej', ['文件'])).toEqual([])
    expect(picker.match('nj', ['文件'])).toEqual([])
  })

  it('多音字每个读音都认:行 = xing、hang', () => {
    const picker = pickerWith(toyPack)
    expect(picked(picker, 'hang', ['银行', '行走']).sort()).toEqual(['行走', '银行'])
    expect(picked(picker, 'yinxing', ['银行'])).toEqual(['银行'])
    expect(picked(picker, 'xing', ['银行'])).toEqual(['银行'])
  })

  it('原字命中排在全拼前,全拼排在首字母前 —— 哪怕后面那档的形状更好', () => {
    const picker = pickerWith(toyPack)
    expect(picker.match('wen', ['我饿你', '文', 'w-e-n']).map((hit) => hit.tier)).toEqual(['char', 'reading', 'initial'])
    expect(picked(picker, 'wen', ['我饿你', '文', 'w-e-n'])).toEqual(['w-e-n', '文', '我饿你'])
  })

  it('同一档里多用整个读法的排前:zhg 里中国(zh + g)胜过这还个(z + h + g)', () => {
    expect(picked(pickerWith(toyPack), 'zhg', ['这还个', '中国'])).toEqual(['中国', '这还个'])
  })

  it('一段读法可以拆成两个字的:xian 既是先,也是西安', () => {
    expect(picked(pickerWith(toyPack), 'xian', ['西安', '先']).sort()).toEqual(['先', '西安'])
  })

  it('不登记读法包,汉字只按原字命中', () => {
    expect(pickerWith().match('wj', ['文件'])).toEqual([])
  })

  it('中日韩的原字照常按子序列命中,不需要读法包', () => {
    const picker = pickerWith()
    expect(highlighted(picker, '한국', '대한민국')).toEqual(['한', '국'])
    expect(highlighted(picker, 'かな', 'かたかな')).toEqual(['かな'])
    expect(highlighted(picker, '文件', '旧文件夹')).toEqual(['文件'])
  })
})

describe('陌生能力演练:核心不改,登记一只韩文读法包就认初声与打到一半的音节', () => {
  it('读法与查询两边一样做 NFKC,输入法打到一半的「하」「한ㄱ」「한구」与初声「ㅎㄱ」都挑得出 한국', () => {
    const picker = pickerWith(toyHangulPack)
    const texts = ['한국어 공부', '서울']
    for (const query of ['ㅎ', '하', '한ㄱ', '한구', 'ㅎㄱ']) expect(picked(picker, query, texts)).toEqual(['한국어 공부'])
    expect(picker.match('ㅎㄱ', texts)[0].tier).toBe('reading')
    expect(picker.match('한구', texts)[0].tier).toBe('initial')
    expect(picked(picker, 'ㅅㅇ', texts)).toEqual(['서울'])
  })
})

describe('读法包的登记与缓存', () => {
  it('同一个字的读法只向读法包要一次:几千个候选、反复挑,调用次数等于出现过的不同的字数', () => {
    const asked: string[] = []
    const counting: ReadingPack = { id: 'counting', readings: (char) => { asked.push(char); return TOY_READINGS[char] ?? [] } }
    const picker = pickerWith(counting)
    const texts = Array.from({ length: 3000 }, (_, index) => `文件${index % 2 === 0 ? '中国' : '银行'}-${index}`)
    expect(picker.match('wjzg', texts)).toHaveLength(1500)
    expect(picker.match('wjyh', texts)).toHaveLength(1500)
    expect(asked.sort()).toEqual(['中', '国', '文', '件', '银', '行'].sort())
  })

  it('登记或撤掉一个读法包,缓存跟着清;撤销函数可以调两次', () => {
    const picker = pickerWith()
    expect(picker.match('wj', ['文件'])).toEqual([])
    const unregister = picker.registerReadingPack(toyPack, 'test')
    expect(picker.match('wj', ['文件'])).toHaveLength(1)
    unregister()
    unregister()
    expect(picker.match('wj', ['文件'])).toEqual([])
  })

  it('同名的读法包登记第二次抛错,说清是谁先登记的', () => {
    const picker = pickerWith(toyPack)
    expect(() => picker.registerReadingPack({ id: 'toy', readings: () => [] }, 'ext:other')).toThrow('读法包 toy 已经由 test 登记过,ext:other 不能再登记同名的')
  })

  it('两个读法包的读法合在一起认;一个读法包抛错只当它这个字没有读法、记一行 warn,别的包照常', () => {
    const warnings: unknown[] = []
    const log: Logger = { ...noopLogger, warn: (msg: string, fields?: Record<string, unknown>) => { warnings.push({ msg, pack: fields?.pack }) } }
    const picker = new Picker({ log })
    picker.registerReadingPack({ id: 'broken', readings: () => { throw new Error('坏了') } }, 'test')
    picker.registerReadingPack(toyPack, 'test')
    picker.registerReadingPack({ id: 'extra', readings: (char) => (char === '文' ? ['bun'] : []) }, 'test')
    expect(picked(picker, 'wj', ['文件'])).toEqual(['文件'])
    expect(picked(picker, 'bunjian', ['文件'])).toEqual(['文件'])
    expect(warnings).toContainEqual({ msg: 'reading pack failed', pack: 'broken' })
  })
})
