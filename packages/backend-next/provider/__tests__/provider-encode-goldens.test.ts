import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { ENCODE_FIXTURES, encodeRequest, ledgerNames } from '../../../../scripts/next-gate/view-goldens.js'

describe('编码金样(模型看到的消息列表 → 两家的请求体)', () => {
  for (const name of ledgerNames()) {
    it(`${name}:OpenAI Chat 与 Anthropic Messages 的请求体逐字等于金样`, () => {
      const encoded = encodeRequest(name)
      expect(encoded.openai).toEqual(JSON.parse(readFileSync(path.join(ENCODE_FIXTURES, `${name}.openai.json`), 'utf8')))
      expect(encoded.anthropic).toEqual(JSON.parse(readFileSync(path.join(ENCODE_FIXTURES, `${name}.anthropic.json`), 'utf8')))
    })
  }
})
