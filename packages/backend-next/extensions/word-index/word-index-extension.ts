import { fileURLToPath } from 'node:url'
import { defineExtension, type ExtensionApi } from '@onething/backend-next/extension'

export interface WordIndex {
  readonly counts: Readonly<Record<string, number>>
  readonly words: number
}

export interface WordIndexExports extends Record<string, unknown> {
  read(): Promise<WordIndex | null>
  rebuild(texts: readonly string[]): Promise<WordIndex>
  ensure(texts: readonly string[]): Promise<WordIndex>
}

export const WORD_INDEX_FILE = 'index.json'

const WORKER_FILE = fileURLToPath(new URL('./word-index-worker.ts', import.meta.url))

function build(api: ExtensionApi, texts: readonly string[]): Promise<WordIndex> {
  return new Promise<WordIndex>((resolve, reject) => {
    const worker = api.process.worker(WORKER_FILE, { texts: [...texts] })
    worker.onMessage((value) => resolve(value as WordIndex))
    void worker.exited.then((code) => { if (code !== 0) reject(new Error(`索引 Worker 退出码 ${code}`)) })
  })
}

export const wordIndexExtension = defineExtension({
  manifest: {
    id: 'word-index',
    name: '演练:Worker + derived 存储',
    version: '0.0.0',
    description: '试车题 T14:扩展拥有一个 Worker(数词频)与一份 derived 存储(index.json);索引是派生物,文件删了 ensure 会自己重建。不进内置名册,只给测试与成绩表用。',
    storage: { kinds: ['derived'] },
  },
  activate(api) {
    const exports: WordIndexExports = {
      read: () => api.storage.readJson<WordIndex>('derived', WORD_INDEX_FILE),
      rebuild: async (texts) => {
        const index = await build(api, texts)
        await api.storage.writeJson('derived', WORD_INDEX_FILE, index)
        return index
      },
      ensure: async (texts) => (await exports.read()) ?? exports.rebuild(texts),
    }
    return exports
  },
})
