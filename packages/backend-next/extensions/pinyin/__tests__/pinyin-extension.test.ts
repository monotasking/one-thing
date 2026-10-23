import { afterEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { sessionContract } from '@onething/contract/session'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { pinyinExtension, pinyinReadings } from '../pinyin-extension.js'

let world: World
afterEach(async () => { await world?.dispose() })

const overHttp = () => new Client(new Transport({ baseUrl: world.address!.baseUrl, token: world.address!.token })).of(sessionContract)

async function seed(titles: readonly string[]): Promise<void> {
  for (const title of titles) {
    world.clock.advance(1000)
    await world.sessions.create({ title })
  }
}

const listed = async (query: string): Promise<Array<[string | null, string | undefined, string]>> => (await overHttp().queries.list({ query })).items
  .map((card) => [card.title, card.match?.tier, (card.match?.ranges ?? []).map((range) => card.title?.slice(range.start, range.end)).join('|')])

describe('pinyin 读法包', () => {
  it('一个汉字的读法是它全部的拼音:多音字每个读音都有,不带声调,ü 写 v;繁体字也有;不是汉字的没有', () => {
    expect(pinyinReadings('行')).toEqual(expect.arrayContaining(['xing', 'hang']))
    expect(pinyinReadings('文')).toEqual(['wen'])
    expect(pinyinReadings('绿')).toContain('lv')
    expect(pinyinReadings('們')).toEqual(['men'])
    for (const char of ['a', 'é', '。', 'か', '한', '𠀀']) expect(pinyinReadings(char)).toEqual([])
  })

  it('会话列表按标题挑:wj 挑出文件、全拼与混打都中,位置标在原字上;夹也读 xia,所以 xi 是它读法的开头', async () => {
    world = await buildWorld({ http: true, extensions: [pinyinExtension] })
    await seed(['文件系统重构', '修网络问题', '整理文件夹'])
    expect(await listed('wj')).toEqual([['文件系统重构', 'initial', '文件'], ['整理文件夹', 'initial', '文件']])
    expect(await listed('wjxt')).toEqual([['文件系统重构', 'initial', '文件系统']])
    expect(await listed('wenjian')).toEqual([['文件系统重构', 'reading', '文件'], ['整理文件夹', 'reading', '文件']])
    expect(await listed('文j')).toEqual([['文件系统重构', 'initial', '文件'], ['整理文件夹', 'initial', '文件']])
    expect(await listed('wen件xi')).toEqual([['文件系统重构', 'reading', '文件系'], ['整理文件夹', 'initial', '文件夹']])
    expect(await listed('wangluo')).toEqual([['修网络问题', 'reading', '网络']])
  })

  it('多音字两个读音都挑得出:银行 = yinhang,也认 yinxing;行走 = xingzou', async () => {
    world = await buildWorld({ http: true, extensions: [pinyinExtension] })
    await seed(['去银行', '行走'])
    expect((await listed('yinhang')).map(([title]) => title)).toEqual(['去银行'])
    expect((await listed('yinxing')).map(([title]) => title)).toEqual(['去银行'])
    expect((await listed('hang')).map(([title]) => title)).toEqual(['行走', '去银行'])
    expect((await listed('xingzou')).map(([title]) => title)).toEqual(['行走'])
  })

  it('原字命中排在全拼前,全拼排在首字母前', async () => {
    world = await buildWorld({ http: true, extensions: [pinyinExtension] })
    await seed(['我饿你', '文', 'wen 笔记'])
    expect(await listed('wen')).toEqual([['wen 笔记', 'char', 'wen'], ['文', 'reading', '文'], ['我饿你', 'initial', '我饿你']])
  })

  it('日文、韩文的原字照常按子序列命中', async () => {
    world = await buildWorld({ http: true, extensions: [pinyinExtension] })
    await seed(['カタカナの練習', '대한민국 여행'])
    expect(await listed('カナ')).toEqual([['カタカナの練習', 'char', 'カナ']])
    expect(await listed('한국')).toEqual([['대한민국 여행', 'char', '한|국']])
  })
})
