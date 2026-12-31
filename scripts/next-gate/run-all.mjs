#!/usr/bin/env node

import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isMain } from './lib/next-structure.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
export const GATES = ['core-gate', 'stage-gate', 'name-gate', 'entry-gate', 'extension-gate', 'old-import-gate', 'assembly-gate', 'retired-name-gate', 'sys-gate', 'core-size', 'extension-api-gate']
if (isMain(import.meta.url)) {
  const list = process.argv.includes('--list')

  let failed = 0
  for (const gate of GATES) {
    for (const args of list ? [['--list']] : [['--self-test'], []]) {
      const result = spawnSync(process.execPath, [path.join(here, `${gate}.mjs`), ...args], { stdio: 'inherit' })
      if (result.status !== 0) { failed += 1; break }
    }
  }
  if (!list) {
    for (const script of ['feature-map.mjs', 'scorecard.mjs']) {
      const result = spawnSync(process.execPath, [path.join(here, script), '--check'], { stdio: 'inherit' })
      if (result.status !== 0) failed += 1
    }
  }
  if (failed > 0) {
    console.error(`[next:gate] failed: ${failed} / ${GATES.length} 道门红`)
    process.exit(1)
  }
  console.log(`[next:gate] ok — ${GATES.length} 道门自检通过且全绿,功能地图与成绩表一致`)
}
