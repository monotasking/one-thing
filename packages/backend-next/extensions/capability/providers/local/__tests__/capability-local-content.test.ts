import { describe, expect, it } from 'vitest'
import type { FetchedPage } from '../../../capability-web-fetch.js'
import { pageContent } from '../capability-local-content.js'

const URL_OF_PAGE = 'https://example.com/docs/page'

function read(mime: string, content: string | Buffer, charset: string | null = null): Promise<FetchedPage> {
  return pageContent({ url: URL_OF_PAGE, mime, charset, bytes: Buffer.from(content as string) })
}

const PROSE = '这是一段足够长的正文,用来说明页面到底在讲什么,好让正文和导航分得开。'.repeat(8)

function pdf(text: string): Buffer {
  const stream = `BT /F1 24 Tf 72 720 Td (${text}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let body = '%PDF-1.4\n'
  const offsets = objects.map((object, index) => {
    const offset = body.length
    body += `${index + 1} 0 obj\n${object}\nendobj\n`
    return offset
  })
  const table = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  return Buffer.from(`${body}xref\n0 6\n0000000000 65535 f \n${table}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF\n`, 'latin1')
}

describe('pageContent', () => {
  it('网页取正文、去掉导航和脚本,链接变成完整地址', async () => {
    const html = `<html><head><title>说明</title><style>.x{}</style></head><body><nav><a href="/">首页</a><a href="/all">全部栏目</a></nav><article><h1>说明</h1><p>${PROSE}</p><p>见<a href="../guide">指南</a>。</p><pre><code class="language-ts">const a = 1\nconst b = 2</code></pre><p>${PROSE}</p></article><script>track()</script></body></html>`
    const page = await read('text/html', html)
    expect(page.title).toBe('说明')
    expect(page.markdown).toContain('[指南](https://example.com/guide)')
    expect(page.markdown).toContain('const a = 1\nconst b = 2')
    expect(page.markdown).not.toMatch(/track\(\)|全部栏目/)
  })

  it('数据表格留成表格,排版用的表格拆开', async () => {
    const data = await read('text/html', `<body><p>${PROSE}</p><table><tr><th>名</th><th>值</th></tr><tr><td>甲</td><td>1</td></tr></table></body>`)
    expect(data.markdown).toMatch(/\|\s*甲\s*\|\s*1\s*\|/)
    const layout = await read('text/html', `<body><table><tr><td><div><p>${PROSE}</p><p>第二段</p></div></td></tr></table></body>`)
    expect(layout.markdown).not.toContain('|')
    expect(layout.markdown).toContain('第二段')
  })

  it('列表页的链接不会被当成正文以外的东西丢掉', async () => {
    const items = Array.from({ length: 30 }, (_, index) => `<li><a href="/n/${index}">第 ${index} 条通知的标题</a></li>`).join('')
    const page = await read('text/html', `<body><div><ul>${items}</ul></div></body>`)
    expect(page.markdown).toContain('[第 0 条通知的标题](https://example.com/n/0)')
    expect(page.markdown).toContain('第 29 条通知的标题')
  })

  it.each([
    ['省略 html 与 body', '<!doctype html><title>题</title><p>你好'],
    ['只省略 html', '<title>题</title><body class="x"><p>你好</p></body>'],
    ['只省略 body', '<html lang="zh"><head><title>题</title></head><p>你好</p></html>'],
  ])('%s的网页照样读得到', async (_name, html) => {
    expect(await read('text/html', html)).toEqual({ url: URL_OF_PAGE, title: '题', markdown: '你好' })
  })

  it('没有正文、只有脚本的页面说要运行脚本,带上读到的那一点', async () => {
    const shell = (body: string): string => `<body><div id="root">${body}</div>${'<script src="/a.js"></script>'.repeat(5)}</body>`
    await expect(read('text/html', shell('加载中'))).rejects.toMatchObject({ problem: 'needs-script', worthTryingElsewhere: true, partial: { markdown: '加载中' } })
    await expect(read('text/html', shell(''))).rejects.toMatchObject({ problem: 'needs-script', partial: null })
    await expect(read('text/html', '')).rejects.toMatchObject({ problem: 'no-text' })
  })

  it.each([['响应头', 'gbk', ''], ['页面里的 meta', null, '<meta charset="gb2312">']])('GBK 编码按%s认', async (_where, charset, meta) => {
    const chinese = Buffer.from([0xd6, 0xd0, 0xce, 0xc4])
    const page = await read('text/html', Buffer.concat([Buffer.from(`<html><head>${meta}</head><body><p>`), chinese, Buffer.from('</p></body></html>')]), charset)
    expect(page.markdown).toBe('中文')
  })

  it('认不出的编码名按 UTF-8 读', async () => {
    expect((await read('text/plain', '中文', 'nonsense-1')).markdown).toBe('中文')
  })

  it.each(['text/markdown', 'text/plain', 'application/json', 'application/ld+json', 'application/xml', ''])('%s 原样返回', async (mime) => {
    expect((await read(mime, '# a\n\n<b>{"x":1}</b>')).markdown).toBe('# a\n\n<b>{"x":1}</b>')
  })

  it.each([['image/png', '\u0089PNG'], ['application/zip', 'PK'], ['application/octet-stream', 'a\0b']])('%s 不读,也不换一家', async (mime, content) => {
    await expect(read(mime, content)).rejects.toMatchObject({ problem: 'unsupported-type', detail: { mime }, worthTryingElsewhere: false })
  })

  it('PDF 抽出文字并标页码,类型写错也认得', async () => {
    expect((await read('application/octet-stream', pdf('Hello PDF'))).markdown).toBe('[p.1/1]\n\nHello PDF')
  })

  it('没有文字和打不开的 PDF 分开说', async () => {
    await expect(read('application/pdf', pdf(''))).rejects.toMatchObject({ problem: 'pdf-no-text', detail: { pages: 1 } })
    await expect(read('application/pdf', '%PDF-1.4 broken')).rejects.toMatchObject({ problem: 'pdf-unreadable' })
  })
})
