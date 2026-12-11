import type { BlockModel } from '../../model/blocks'
import { imageRefMarkdown } from '../asset/image-ref'

export function blockSourceText(model: BlockModel): string {
  if (model.kind === 'image') return imageRefMarkdown(model.ref, model.alt, model.title)
  if ('source' in model && typeof model.source === 'string') return model.source
  try {
    return JSON.stringify(model, null, 2)
  } catch (thrown) {
    return String(thrown)
  }
}
