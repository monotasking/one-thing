import { pinyin } from 'pinyin-pro'
import { defineExtension } from '@onething/backend-next/extension'

const HAN_CHAR = /^\p{Script=Han}$/u
const PINYIN_SYLLABLE = /^[a-z]+$/

export function pinyinReadings(char: string): string[] {
  if (!HAN_CHAR.test(char)) return []
  return pinyin(char, { toneType: 'none', type: 'array', multiple: true, v: true }).filter((reading) => PINYIN_SYLLABLE.test(reading))
}

export const pinyinExtension = defineExtension({
  manifest: {
    id: 'pinyin',
    name: '拼音',
    version: '0.0.0',
    description: '中文的读法包:给列表挑选(会话列表按标题挑,以后的 @文件、命令、笔记文件名)登记一个读法包,一个汉字的读法是它的全部拼音 —— 多音字每个读音都算(行 = xing、hang、heng),不带声调,ü 写成 v(绿 = lv、lu),用 pinyin-pro 查;不是汉字的字没有读法。于是挑选时可以打全拼(wenjian)、首字母(wj)、没打完的一截(zhon),或字与拼音混打(文j、wen件);排序上原字命中 > 全拼 > 首字母(docs/design/rewrite-2026-10/picking.md)。',
  },
  activate(api) {
    api.pick.registerReadingPack({ id: 'pinyin', readings: pinyinReadings })
  },
})
