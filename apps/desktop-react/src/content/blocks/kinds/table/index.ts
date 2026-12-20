import { commitTable } from '../../../markdown/table-tail'
import { registerBlock } from '../../registry'
import { Table } from './Table'
import { tableToCsv, tableToMarkdown } from './serialize'

registerBlock({
  kind: 'table',
  presentation: 'object',
  stream: {
    midway: 'hold',
    settled: 'swap',
    failure: 'source',
    identity: 'origin',
    geometry: 'reserve',
    commit: commitTable,
  },
  Component: Table,
  eave: 'hover',
  flush: true,
  fullHeight: true,
  frontActions: 1,
  actions: (model) => [
    { verb: 'copy', what: 'markdown', text: tableToMarkdown(model) },
    { verb: 'download', what: 'csv', filename: 'table.csv', text: tableToCsv(model) },
    { verb: 'download', what: 'markdown', filename: 'table.md', text: tableToMarkdown(model) },
    { verb: 'copy', what: 'csv', text: tableToCsv(model) },
  ],
}, import.meta.hot)
