import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDialogDirectoryMemory } from '../dialog-directory'

describe('打开对话框从哪个目录开始', () => {
  let dir: string
  let file: string

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'dialog-directory-'))
    file = path.join(dir, 'dialog-directory.json')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('什么都没记过时不递,交给 Electron 的缺省', () => {
    expect(createDialogDirectoryMemory(file).defaultPathFor(undefined)).toBeUndefined()
  })

  it('调用方给了 defaultPath 就照用', () => {
    const memory = createDialogDirectoryMemory(file)
    memory.remember({ canceled: false, filePaths: [path.join(dir, 'a', 'b')] })
    expect(memory.defaultPathFor('/given')).toBe('/given')
  })

  it('记的是选中那一项所在的目录,重开 app 也在', () => {
    const projects = path.join(dir, 'projects')
    mkdirSync(path.join(projects, 'one'), { recursive: true })
    const memory = createDialogDirectoryMemory(file)
    memory.remember({ canceled: false, filePaths: [path.join(projects, 'one')] })
    expect(memory.defaultPathFor(undefined)).toBe(projects)
    expect(createDialogDirectoryMemory(file).defaultPathFor(undefined)).toBe(projects)
  })

  it('取消不更新', () => {
    const memory = createDialogDirectoryMemory(file)
    memory.remember({ canceled: false, filePaths: [path.join(dir, 'x')] })
    memory.remember({ canceled: true, filePaths: [] })
    expect(memory.defaultPathFor(undefined)).toBe(dir)
  })

  it('记住的目录已经不在了就不递', () => {
    const gone = path.join(dir, 'gone')
    mkdirSync(gone)
    const memory = createDialogDirectoryMemory(file)
    memory.remember({ canceled: false, filePaths: [path.join(gone, 'file.txt')] })
    rmSync(gone, { recursive: true })
    expect(memory.defaultPathFor(undefined)).toBeUndefined()
  })

  it('文件坏了当没记过', () => {
    writeFileSync(file, '{not json')
    expect(createDialogDirectoryMemory(file).defaultPathFor(undefined)).toBeUndefined()
    writeFileSync(file, JSON.stringify({ directory: 'relative/path' }))
    expect(createDialogDirectoryMemory(file).defaultPathFor(undefined)).toBeUndefined()
  })
})
