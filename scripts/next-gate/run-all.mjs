#!/usr/bin/env node
// 新后端的全部结构门,一次跑完(package.json: next:gate / next:check)。
//
// 每道门先跑 `--self-test`(门在脏夹具上会红、在干净夹具上会绿),再跑真判;任何一步非零就整体红。
// 自检先于真判是因为新包起步时几乎没有代码,「门绿」在那时候什么都不证明,「门会红」才证明门是真的。
// 用法:node scripts/next-gate/run-all.mjs [--list]   (--list 透传给每道门,打全表不判)
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
export const GATES = ['core-gate', 'stage-gate', 'name-gate', 'entry-gate', 'extension-gate', 'old-import-gate', 'assembly-gate']
const list = process.argv.includes('--list')

let failed = 0
for (const gate of GATES) {
  for (const args of list ? [['--list']] : [['--self-test'], []]) {
    const result = spawnSync(process.execPath, [path.join(here, `${gate}.mjs`), ...args], { stdio: 'inherit' })
    if (result.status !== 0) { failed += 1; break }
  }
}
if (failed > 0) {
  console.error(`[next:gate] failed: ${failed} / ${GATES.length} 道门红`)
  process.exit(1)
}
console.log(`[next:gate] ok — ${GATES.length} 道门自检通过且全绿`)
