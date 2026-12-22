/** `ocr` 能力：把一个文件识别成逐页文本。`pipeline` 出口，不产出 `file_id`。 */
import type { CapabilityManifest } from './capability-types.js'

export const OCR_CAPABILITY: CapabilityManifest = {
  id: 'ocr',
  surface: 'pipeline',
  usageUnit: 'page',
  effects: ['net_fetch'],
}

export interface OcrRequest {
  readonly data: Uint8Array
  readonly filename: string
  readonly mimeType?: string
  readonly purpose: 'text_recognition' | 'rich_layout_recognition'
  readonly signal: AbortSignal
}

export interface OcrPage {
  readonly index: number
  readonly text: string
  readonly finishReason?: 'stop' | 'length'
}

export interface OcrResult {
  readonly pageCount: number
  readonly pages: readonly OcrPage[]
}

export interface OcrProvider {
  recognize(request: OcrRequest): Promise<OcrResult>
}
