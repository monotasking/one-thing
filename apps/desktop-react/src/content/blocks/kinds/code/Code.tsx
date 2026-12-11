import type { BlockModel } from '../../../model/blocks'
import { CodeLines, sourceCodeLines } from '../../../code/CodeLines'
import { useHighlight } from '../../../code/useHighlight'

type CodeModel = Extract<BlockModel, { kind: 'code' }>

export function Code({ model }: { model: CodeModel }) {
  const highlighted = useHighlight(model.source, model.lang)

  return <CodeLines lines={sourceCodeLines(model.source, highlighted)} numbers={model.numbers ?? 'none'} />
}
