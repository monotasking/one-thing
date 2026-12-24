import { CodeLines, sourceCodeLines, splitLines } from '../../code/CodeLines'
import { CodeEditor } from '../../code/CodeEditor'
import { useHighlight } from '../../code/useHighlight'
import { VIEWER_SKIP_LINES } from '../../../data/viewer-kinds'
import { acceptsTyping, isEditableFile } from '../../../data/viewer-source'
import { useT } from '../../../i18n'
import { registerViewer, disposeRegistrations } from '../registry'
import type { ViewerBodyProps } from '../registry'

export function CodePeek({ source, lang, wrap }: { source: string; lang: string | null; wrap: boolean }) {
  const highlighted = useHighlight(source, lang)
  const lines = sourceCodeLines(source, highlighted)
  return (
    <CodeLines
      lines={lines}
      numbers="single"
      wrap={wrap}
      skip={lines.length > VIEWER_SKIP_LINES}
      testId="viewer-code"
      rootAttrs={{ 'data-viewer-lines': String(lines.length) }}
      rowAttrs={(_line, index) => ({ 'data-line': String(index + 1) })}
    />
  )
}

export function CodeCanvas({ file, view, typing, onView, lang }: ViewerBodyProps & { lang: string | null }) {
  const t = useT()
  if (!isEditableFile(file)) return null
  if (!typing) return <CodePeek source={file.content} lang={lang} wrap={view.wrap} />
  return (
    <CodeEditor
      text={typing.text ?? file.content}
      lang={lang}
      wrap={view.wrap}
      label={t('viewer.editing', { name: file.name })}
      readOnly={!acceptsTyping(file)}
      jumpLine={view.currentLine}
      takeFocus={typing.takeFocus}
      base={typing.base}
      onText={typing.onText}
      onCaretLine={(caretLine) => onView({ caretLine })}
      onShowChange={typing.onShowChange}
    />
  )
}

export { splitLines }

function CodeBody(props: ViewerBodyProps) {
  return props.file.kind === 'code' ? <CodeCanvas {...props} lang={props.file.lang} /> : null
}

registerViewer({
  id: 'code',
  match: (file) => file.kind === 'code',
  Body: CodeBody,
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
