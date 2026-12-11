import type { ThemedToken } from 'shiki/types'
import type { HighlightedLines } from './highlight'
import s from './CodeLines.module.css'


export interface CodeLine {
  readonly text: string
  readonly tokens?: readonly ThemedToken[]
  readonly oldNo?: number
  readonly newNo?: number
  readonly mark?: 'add' | 'del'
}

export interface CodeLinesProps {
  readonly lines: readonly CodeLine[]
  readonly numbers: 'none' | 'single' | 'both'
  readonly wrap?: boolean
  readonly currentLine?: number
  readonly signs?: boolean
  readonly skip?: boolean
  readonly testId?: string
  readonly rootAttrs?: Record<string, string | undefined>
  readonly rowAttrs?: (line: CodeLine, index: number) => Record<string, string | undefined>
}

const NUMBER_CLASS = { none: undefined, single: s.numSingle, both: s.numBoth } as const

export function CodeLines({
  lines,
  numbers,
  wrap,
  currentLine,
  signs,
  skip,
  testId,
  rootAttrs,
  rowAttrs,
}: CodeLinesProps) {
  const rootClass = [
    s.root,
    NUMBER_CLASS[numbers],
    wrap ? s.rootWrap : undefined,
    currentLine === undefined ? undefined : s.marksCurrent,
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <pre className={rootClass} data-testid={testId} {...rootAttrs}>
      
      <code className={s.code}>
        {lines.map((line, index) => (
          <span
            key={index}
            className={lineClass(line, skip)}
            data-old-no={line.oldNo}
            data-new-no={line.newNo}
            data-current={
              currentLine !== undefined && line.newNo === currentLine ? 'true' : undefined
            }
            {...rowAttrs?.(line, index)}
          >
            {signs && <span className={s.sign}>{SIGN[line.mark ?? 'ctx']}</span>}
            <span className={s.text}>{line.tokens ? renderTokens(line.tokens) : line.text}</span>
          </span>
        ))}
      </code>
    </pre>
  )
}

const SIGN = { add: '+', del: '\u2212', ctx: ' ' } as const

function lineClass(line: CodeLine, skip: boolean | undefined): string {
  const mark = line.mark === 'add' ? s.lineAdd : line.mark === 'del' ? s.lineDel : undefined
  return [s.line, mark, skip ? s.lineSkip : undefined].filter(Boolean).join(' ')
}

function renderTokens(tokens: readonly ThemedToken[]) {
  return tokens.map((token, index) => (
    <span key={index} style={{ color: token.color }}>
      {token.content}
    </span>
  ))
}

export function splitLines(source: string): string[] {
  const raw = source.split('\n')
  return raw.length > 1 && raw[raw.length - 1] === '' ? raw.slice(0, -1) : raw
}

export function sourceCodeLines(source: string, highlighted?: HighlightedLines): CodeLine[] {
  return splitLines(source).map((text, index) => ({
    text,
    ...(highlighted?.[index] ? { tokens: highlighted[index] } : {}),
    newNo: index + 1,
  }))
}
