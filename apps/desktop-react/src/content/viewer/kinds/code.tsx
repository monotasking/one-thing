import { CodeLines, sourceCodeLines, splitLines } from '../../code/CodeLines'
import { useHighlight } from '../../code/useHighlight'
import { VIEWER_SKIP_LINES } from '../../../data/viewer-kinds'
import { registerViewer, disposeRegistrations } from '../registry'
import type { ViewerBodyProps } from '../registry'

export function CodeCanvas({
  source,
  lang,
  wrap,
  currentLine,
}: {
  source: string
  lang: string | null
  wrap: boolean
  currentLine?: number
}) {
  const highlighted = useHighlight(source, lang)
  const lines = sourceCodeLines(source, highlighted)
  const skip = lines.length > VIEWER_SKIP_LINES

  return (
    <CodeLines
      lines={lines}
      numbers="single"
      wrap={wrap}
      currentLine={currentLine}
      skip={skip}
      testId="viewer-code"
      rootAttrs={{
        'data-viewer-lines': String(lines.length),
        'data-viewer-skip': skip ? 'true' : undefined,
      }}
      rowAttrs={(_line, index) => ({ 'data-line': String(index + 1) })}
    />
  )
}

export { splitLines }


function CodeBody({ file, view }: ViewerBodyProps) {
  if (file.kind !== 'code') return null
  return (
    <CodeCanvas
      source={file.content}
      lang={file.lang}
      wrap={view.wrap}
      currentLine={view.currentLine}
    />
  )
}

registerViewer({
  id: 'code',
  match: (file) => file.kind === 'code',
  Body: CodeBody,
  editable: true,
  lineCount: ({ file }) => (file.kind === 'code' ? splitLines(file.content).length : undefined),
  statusItems: ({ view, onView }) => [
    { id: 'wrap', labelKey: 'viewer.wrap', on: view.wrap, onToggle: () => onView({ wrap: !view.wrap }) },
  ],
  status: ({ file }) =>
    file.kind === 'code'
      ? [file.lang ?? 'text', 'UTF-8', file.content.includes('\r\n') ? 'CRLF' : 'LF'].join(' · ')
      : undefined,
})

if (import.meta.hot) {
  import.meta.hot.dispose(() => disposeRegistrations({ viewers: ['code'] }))
}
