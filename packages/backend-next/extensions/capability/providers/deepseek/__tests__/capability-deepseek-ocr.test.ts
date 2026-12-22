import { describe, expect, it, vi } from 'vitest'
import { createDeepSeekOcrProvider } from '../capability-deepseek-ocr.js'
import type { CapabilityPorts } from '../../../capability-types.js'

function ports(fetchImpl: typeof fetch, key = 'KEY'): CapabilityPorts {
  return {
    async credential(_spaceId, credential) {
      return credential.kind === 'provider' && credential.providerId === 'deepseek' ? key : undefined
    },
    fetch: () => fetchImpl,
  }
}

describe('deepseek ocr provider', () => {
  it('multipart 上传，读 body 判成败，映射逐页结果', async () => {
    const fetchMock = vi.fn(async () => new Response('\n\n' + JSON.stringify({
      id: 'ocr-1', object: 'ocr.result', purpose: 'text_recognition', page_count: 2,
      pages: [{ index: 0, text: '第一页', finish_reason: 'stop' }, { index: 1, text: '第二页', finish_reason: 'length' }],
    }), { status: 200 }))
    const impl = createDeepSeekOcrProvider().create('s1', ports(fetchMock as unknown as typeof fetch))
    const result = await impl.recognize({ data: new Uint8Array([1, 2]), filename: 'doc.pdf', purpose: 'text_recognition', signal: new AbortController().signal })
    expect(result).toEqual({
      pageCount: 2,
      pages: [{ index: 0, text: '第一页', finishReason: 'stop' }, { index: 1, text: '第二页', finishReason: 'length' }],
    })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.deepseek.com/v1/tools/ocr')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer KEY')
    const body = init.body as FormData
    expect(body.get('purpose')).toBe('text_recognition')
    expect((body.get('file') as File).name).toBe('doc.pdf')
  })

  it('200 + error body 也算失败', async () => {
    const impl = createDeepSeekOcrProvider().create('s1', ports((async () => new Response('{"error":{"message":"OCR did not finish in time"}}', { status: 200 })) as unknown as typeof fetch))
    await expect(impl.recognize({ data: new Uint8Array(), filename: 'a.pdf', purpose: 'text_recognition', signal: new AbortController().signal })).rejects.toThrow(/did not finish in time/)
  })
})
