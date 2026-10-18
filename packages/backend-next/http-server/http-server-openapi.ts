import { z } from 'zod'
import { STREAM_PATH, callPath, type Contract } from '@onething/contract/contract-define'

export function openApiDocument(contracts: readonly Contract[]): Record<string, unknown> {
  const paths: Record<string, unknown> = {}
  for (const contract of contracts) {
    const errorCodes = Object.keys(contract.errors)
    for (const [kind, specs] of [['命令', contract.commands], ['查询', contract.queries]] as const) {
      for (const [name, spec] of Object.entries(specs)) {
        paths[callPath(contract.id, name)] = {
          post: {
            operationId: `${contract.id}.${name}`,
            tags: [contract.id],
            summary: `(${kind})${spec.description}`,
            requestBody: { required: true, content: { 'application/json': { schema: jsonSchema(spec.input, 'input') } } },
            responses: {
              200: { description: '出参', content: { 'application/json': { schema: jsonSchema(spec.output, 'output') } } },
              400: { description: errorCodes.length === 0 ? 'INVALID_INPUT' : `INVALID_INPUT,或契约里声明的错误码:${errorCodes.join(' / ')}`, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
            },
          },
        }
      }
    }
  }
  paths[STREAM_PATH] = {
    get: {
      operationId: 'stream',
      summary: '事件流(SSE):每条会话账本记录一帧 record,每条 Job 账本记录一帧 job({ jobId, record },全推、不回放),每个信号一帧 signal,回放完一帧 ready;data 是 JSON',
      parameters: [
        { name: 'session', in: 'query', required: false, schema: { type: 'string' }, description: '先回放这个会话的账本' },
        { name: 'after', in: 'query', required: false, schema: { type: 'integer' }, description: '只回放 seq 大于它的记录' },
      ],
      responses: { 200: { description: 'text/event-stream' } },
    },
  }
  return {
    openapi: '3.1.0',
    info: { title: 'onething backend-next', version: '0', description: '每条契约命令 / 查询是自己的一条 POST,请求体即入参、2xx 应答体即出参;失败答 { error: { code, message, details? } }:UNAUTHORIZED 401、NOT_FOUND 404、INTERNAL 500,其余 400。' },
    security: [{ bearer: [] }],
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer', description: 'token 在 <store>/run/http.json' } },
      schemas: {
        Error: {
          type: 'object',
          required: ['error'],
          properties: { error: { type: 'object', required: ['code', 'message'], properties: { code: { type: 'string' }, message: { type: 'string' }, details: {} } } },
        },
      },
    },
    paths,
  }
}

function jsonSchema(schema: z.ZodType, io: 'input' | 'output'): Record<string, unknown> {
  const { $schema: _dropped, ...rest } = z.toJSONSchema(schema, { io, unrepresentable: 'any' })
  return rest
}
