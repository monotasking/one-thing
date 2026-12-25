import { createRequire } from 'node:module'
import { OPS, run } from './mcp-bench-tracker.mjs'

const require = createRequire(new URL('../../packages/backend-next/package.json', import.meta.url))
const { Server } = require('@modelcontextprotocol/server')
const { StdioServerTransport } = require('@modelcontextprotocol/server/stdio')
const server = new Server({ name: 'tracker', version: '1.0.0' }, { capabilities: { tools: {} } })
server.setRequestHandler('tools/list', async () => ({ tools: OPS }))
server.setRequestHandler('tools/call', async ({ params }) => {
  const result = run(process.env.TRACKER_DB, params.name, params.arguments ?? {})
  return { content: [{ type: 'text', text: result.text }], isError: !result.ok }
})
server.connect(new StdioServerTransport())
