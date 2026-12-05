import { describe, expect, it } from 'vitest'
import { parseSkill } from '../skills-parse.js'

const at = '/s/pdf/SKILL.md'
const parse = (frontmatter: string, dirName = 'pdf') => parseSkill(`---\n${frontmatter}\n---\nBody.\n`, dirName, at)

describe('SKILL.md 的解析与宽松校验', () => {
  it('合规的:name、description 与选填字段原样交出,没有诊断;开头的 BOM 与 CRLF 不碍事', () => {
    expect(parseSkill('﻿---\r\nname: pdf\r\ndescription: Fill PDF forms.\r\nlicense: MIT\r\ncompatibility: Needs python3\r\nmetadata:\r\n  author: me\r\n  version: 2\r\nallowed-tools: Read Bash\r\n---\r\nBody\r\n', 'pdf', at)).toEqual({
      skill: { name: 'pdf', description: 'Fill PDF forms.', license: 'MIT', compatibility: 'Needs python3', metadata: { author: 'me', version: '2' }, allowedTools: 'Read Bash' },
      problems: [],
    })
  })

  it('description 缺了、是空的、frontmatter 没有或不是 YAML:不加载,记一条 error', () => {
    for (const result of [parse('name: pdf'), parse('name: pdf\ndescription: "  "'), parseSkill('# no frontmatter', 'pdf', at), parse('name: [pdf\ndescription: x')]) {
      expect(result.skill).toBeNull()
      expect(result.problems.at(-1)).toMatchObject({ location: at, level: 'error' })
    }
  })

  it('值里有冒号却没加引号:补上引号再解析一次,照样加载', () => {
    expect(parse('name: pdf\ndescription: Use when: the user mentions PDFs').skill?.description).toBe('Use when: the user mentions PDFs')
  })

  it('名字不合规范照样加载,各记一条 warning;没有 name 用目录名', () => {
    const wrong = parse('name: PDF_Tools\ndescription: x')
    expect(wrong.skill?.name).toBe('PDF_Tools')
    expect(wrong.problems.map((p) => p.level)).toEqual(['warning', 'warning'])
    expect(parse('description: x').skill?.name).toBe('pdf')
    expect(parse(`name: ${'a'.repeat(65)}\ndescription: x`, 'a'.repeat(65)).problems).toHaveLength(1)
  })

  it('超长的 description 与 compatibility 照样加载,原样不截断,各记一条 warning;metadata 只留标量值;allowed-tools 写成列表时用空格连起来', () => {
    const long = parse(`name: pdf\ndescription: ${'d'.repeat(1025)}\ncompatibility: ${'c'.repeat(501)}\nmetadata:\n  ok: yes\n  nested: { a: 1 }\nallowed-tools: [Read, Grep]`)
    expect(long.skill).toMatchObject({ description: 'd'.repeat(1025), compatibility: 'c'.repeat(501), metadata: { ok: 'yes' }, allowedTools: 'Read Grep' })
    expect(long.problems).toHaveLength(3)
  })
})
