import { z } from 'zod'

export const MCP_SETTINGS_VERSION = 1

const serverFields = {
  id: z.string().regex(/^[a-z0-9_-]+$/, 'id 只许小写字母、数字、_ 与 -'),
  name: z.string().min(1).optional(),
  enabled: z.boolean().default(true),
  approval: z.enum(['ask', 'auto']).default('ask'),
}

const stdioServerSchema = z.object({
  ...serverFields,
  transport: z.literal('stdio'),
  command: z.string().min(1),
  args: z.array(z.string()).default([]),
  env: z.record(z.string(), z.string()).optional(),
  cwd: z.string().min(1).optional(),
})

const httpServerSchema = z.object({
  ...serverFields,
  transport: z.literal('http'),
  url: z.url({ protocol: /^https?$/ }),
  headers: z.record(z.string(), z.string()).optional(),
})

export const mcpSettingsSchema = z.object({
  servers: z.array(z.discriminatedUnion('transport', [stdioServerSchema, httpServerSchema]))
    .default([])
    .refine((servers) => new Set(servers.map((server) => server.id)).size === servers.length, 'servers 里的 id 有重复'),
})

export type McpStdioServerSettings = z.infer<typeof stdioServerSchema>

export type McpHttpServerSettings = z.infer<typeof httpServerSchema>

export type McpServerSettings = McpStdioServerSettings | McpHttpServerSettings

export type McpApproval = McpServerSettings['approval']

export interface McpSettings extends Record<string, unknown> {
  readonly servers: readonly McpServerSettings[]
}

export function mcpServerName(server: McpServerSettings): string {
  return server.name ?? server.id
}

export function sameMcpConnection(a: McpServerSettings, b: McpServerSettings): boolean {
  return JSON.stringify({ ...a, approval: undefined }) === JSON.stringify({ ...b, approval: undefined })
}
