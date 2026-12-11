import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { appAlreadyTookKey } from './key-courtesy'
import { configureTerminalScreenFactory } from './registry'
import { currentTerminalFace } from './theme'
import '@xterm/xterm/css/xterm.css'


export interface TerminalFindResults {
  index: number
  count: number
}

export type TerminalFindDirection = 'next' | 'previous'

export interface TerminalScreen {
  readonly element: HTMLElement
  readonly cols: number
  readonly rows: number
  write(data: string, done?: () => void): void
  fit(): { cols: number; rows: number } | null
  resize(cols: number, rows: number): void
  onData(cb: (data: string) => void): void
  onTitleChange(cb: (title: string) => void): void
  find(term: string, direction: TerminalFindDirection): boolean
  clearFind(): void
  onFindResults(cb: (results: TerminalFindResults) => void): void
  refreshFace(): void
  attachKeyGuard(): void
  focusScreen(): void
  dispose(): void
}

export function createXtermScreen(): TerminalScreen {
  const element = document.createElement('div')
  element.dataset.terminalScreen = ''
  element.style.width = '100%'
  element.style.height = '100%'

  const face = currentTerminalFace()
  const term = new Terminal({
    theme: face.theme,
    ...(face.fontFamily ? { fontFamily: face.fontFamily } : {}),
    ...(face.fontSize ? { fontSize: face.fontSize } : {}),
    cursorBlink: true,
    allowProposedApi: true,
    scrollback: 5000,
  })
  const fitAddon = new FitAddon()
  term.loadAddon(fitAddon)
  term.loadAddon(new WebLinksAddon())
  const searchAddon = new SearchAddon()
  term.loadAddon(searchAddon)
  term.open(element)

  let findDecorations = face.find

  return {
    element,
    get cols() {
      return term.cols
    },
    get rows() {
      return term.rows
    },
    write: (data, done) => term.write(data, done),
    fit: () => {
      const proposed = fitAddon.proposeDimensions()
      if (!proposed) return null
      const { cols, rows } = proposed
      if (!Number.isFinite(cols) || !Number.isFinite(rows) || cols <= 0 || rows <= 0) return null
      if (cols !== term.cols || rows !== term.rows) term.resize(cols, rows)
      return { cols, rows }
    },
    resize: (cols, rows) => {
      if (cols > 0 && rows > 0) term.resize(cols, rows)
    },
    onData: (cb) => {
      term.onData(cb)
    },
    onTitleChange: (cb) => {
      term.onTitleChange(cb)
    },
    find: (term_, direction) => {
      const options = {
        ...(findDecorations ? { decorations: findDecorations } : {}),
        ...(direction === 'next' ? { incremental: true } : {}),
      }
      return direction === 'next'
        ? searchAddon.findNext(term_, options)
        : searchAddon.findPrevious(term_, options)
    },
    clearFind: () => searchAddon.clearDecorations(),
    onFindResults: (cb) => {
      searchAddon.onDidChangeResults((e) => cb({ index: e.resultIndex, count: e.resultCount }))
    },
    refreshFace: () => {
      const next = currentTerminalFace()
      term.options.theme = next.theme
      if (next.fontFamily) term.options.fontFamily = next.fontFamily
      if (next.fontSize) term.options.fontSize = next.fontSize
      findDecorations = next.find
    },
    attachKeyGuard: () => {
      term.attachCustomKeyEventHandler((event) => !appAlreadyTookKey(event))
    },
    focusScreen: () => term.focus(),
    dispose: () => term.dispose(),
  }
}

configureTerminalScreenFactory(createXtermScreen)

if (import.meta.hot) {
  import.meta.hot.dispose(() => configureTerminalScreenFactory(undefined))
}
