/**
 * DeepSeek 的 `ocr` 实现 —— 独立 API `/v1/tools/ocr`，逐页返回文本。
 *
 * 上传用 multipart（`purpose` 要在 `file` 之前）；响应在识别期间以换行保活，
 * 所以整份 body 可能以若干 `\n` 开头 —— 先 `trim()` 再 `JSON.parse`。
 * 识别开始后 HTTP 状态已经是 200，失败时 body 是 `{ error: {...} }`，必须读 body 判。
 */
import type { CapabilityPorts, CapabilityProvider } from '../../capability-types.js'
import type { OcrPage, OcrProvider, OcrRequest, OcrResult } from '../../capability-ocr.js'

const OCR_URL = 'https://api.deepseek.com/v1/tools/ocr'
const CREDENTIAL = { kind: 'provider', providerId: 'deepseek' } as const

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

export function createDeepSeekOcrProvider(): CapabilityProvider<OcrProvider> {
  return {
    capabilityId: 'ocr',
    providerId: 'deepseek',
    priority: 30,
    credential: CREDENTIAL,
    create(spaceId: string, ports: CapabilityPorts): OcrProvider {
      return {
        async recognize(request: OcrRequest): Promise<OcrResult> {
          const apiKey = await ports.credential(spaceId, CREDENTIAL)
          if (!apiKey) throw new Error('DeepSeek credential is missing in this space')
          const form = new FormData()
          form.append('purpose', request.purpose)
          form.append('file', new Blob([request.data], { type: request.mimeType ?? 'application/octet-stream' }), request.filename)
          const response = await ports.fetch('ocr')(OCR_URL, {
            method: 'POST',
            signal: request.signal,
            headers: { Authorization: `Bearer ${apiKey}` },
            body: form,
          })
          const body = (await response.text()).trim()
          if (!response.ok) throw new Error(`DeepSeek OCR failed: ${response.status}${body ? ` ${body}` : ''}`)
          let payload: Record<string, unknown> | undefined
          try {
            payload = recordOf(JSON.parse(body))
          } catch {
            throw new Error(`DeepSeek OCR returned an unreadable body: ${body.slice(0, 200)}`)
          }
          const error = recordOf(payload?.error)
          if (error) throw new Error(`DeepSeek OCR failed: ${typeof error.message === 'string' ? error.message : 'unknown error'}`)
          const rawPages = Array.isArray(payload?.pages) ? payload.pages : []
          const pages: OcrPage[] = rawPages.flatMap((item, fallbackIndex): OcrPage[] => {
            const row = recordOf(item)
            if (!row) return []
            const index = typeof row.index === 'number' ? row.index : fallbackIndex
            const text = typeof row.text === 'string' ? row.text : ''
            const finish = row.finish_reason === 'length' ? 'length' : row.finish_reason === 'stop' ? 'stop' : undefined
            return [{ index, text, ...(finish ? { finishReason: finish } : {}) }]
          })
          const pageCount = typeof payload?.page_count === 'number' ? payload.page_count : pages.length
          return { pageCount, pages }
        },
      }
    },
  }
}
