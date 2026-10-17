import { parentPort, workerData } from 'node:worker_threads'

const texts: string[] = (workerData as { texts: string[] }).texts
const counts: Record<string, number> = {}
for (const text of texts) {
  for (const word of text.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (word.length === 0) continue
    counts[word] = (counts[word] ?? 0) + 1
  }
}
parentPort?.postMessage({ counts, words: Object.values(counts).reduce((n, c) => n + c, 0) })
