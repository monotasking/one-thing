import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { en } from './en'
import { zh } from './zh'

const ROOTS = [resolve(__dirname, '..'), resolve(__dirname, '../../../../packages/backend-next'), resolve(__dirname, '../../../../packages/contract')]
const PLACEHOLDER = /未命名|无标题(会话|聊天|项目|任务)|untitled[ -]?(session|chat|project|task|prompt|conversation)\b/i

function sourcesIn(root: string): string[] {
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.(ts|tsx|md)$/.test(file) && !/\.test\.tsx?$|__tests__|node_modules|(^|\/)dist\//.test(file))
    .map((file) => join(root, file))
}

describe('「未命名」不许回来:没标题的会话画骨架,说过话的会话后端一定给标题', () => {
  it('中英字典里一句都没有', () => {
    const words = [...Object.entries(zh), ...Object.entries(en)].filter(([, text]) => PLACEHOLDER.test(text) || /^untitled$/i.test(text))
    expect(words).toEqual([])
  })

  it('壳与新后端的源码里也没有写死的', () => {
    expect(ROOTS.flatMap(sourcesIn).filter((file) => PLACEHOLDER.test(readFileSync(file, 'utf8')))).toEqual([])
  })
})
