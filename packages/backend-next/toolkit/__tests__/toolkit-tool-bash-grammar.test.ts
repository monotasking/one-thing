import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { BASH_PARSER_WASM, bashParser, bashParserWasmFile } from '../tools/toolkit-tool-bash-grammar.js'

const resolvePackageFile = createRequire(import.meta.url).resolve

describe('bash 解析器的 wasm 在哪', () => {
  it('源码里跑:模块旁边没有,按包说明符从 node_modules 解析', () => {
    for (const specifier of Object.values(BASH_PARSER_WASM)) {
      const file = bashParserWasmFile(specifier)
      expect(file).toBe(resolvePackageFile(specifier))
      expect(existsSync(file)).toBe(true)
    }
  })

  it('打成一个包之后:模块旁边有同名文件就用旁边那份', () => {
    const bundleDir = mkdtempSync(path.join(os.tmpdir(), 'onething-next-bash-wasm-'))
    try {
      const bundleUrl = pathToFileURL(path.join(bundleDir, 'backend-next.cjs')).href
      for (const specifier of Object.values(BASH_PARSER_WASM)) {
        const beside = path.join(bundleDir, path.posix.basename(specifier))
        copyFileSync(resolvePackageFile(specifier), beside)
        expect(bashParserWasmFile(specifier, bundleUrl)).toBe(beside)
      }
    } finally {
      rmSync(bundleDir, { recursive: true, force: true })
    }
  })

  it('解析器读得起这两只 wasm、认得出命令', async () => {
    const tree = (await bashParser()).parse('echo hi | wc -l')
    expect(tree?.rootNode.type).toBe('program')
    expect(tree?.rootNode.hasError).toBe(false)
  })
})
