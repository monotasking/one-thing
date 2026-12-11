import type { BlockModel } from '../../../model/blocks'
import { registerBlock } from '../../registry'
import { Figure } from './Figure'
import { mermaidFigureKind } from './mermaid'
import { cachedFigureSvg, registerFigureKind, resolveFigureKind } from './registry'

type FigureModel = Extract<BlockModel, { kind: 'figure' }>

registerFigureKind(mermaidFigureKind, import.meta.hot)

registerBlock({
  kind: 'figure',
  presentation: 'object',
  stream: { midway: 'hold', settled: 'swap', failure: 'source', identity: 'origin', geometry: 'flow' },
  Component: Figure,
  chrome: (model) => ({ id: figureTypeWord(model) }),
  frontActions: 1,
  actions: (model) => [
    { verb: 'zoom', svg: () => cachedFigureSvg(model.figKind, model.source) },
    {
      verb: 'download',
      what: 'png',
      filename: `${figureTypeWord(model)}.png`,
      svg: () => cachedFigureSvg(model.figKind, model.source),
    },
    { verb: 'view-source' },
  ],
}, import.meta.hot)

function figureTypeWord(model: FigureModel): string {
  return resolveFigureKind(model.figKind)?.label?.(model.source) ?? model.figKind
}
