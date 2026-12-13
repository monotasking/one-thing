export const TOOL_RESULT_INLINE_LIMIT_BYTES = 32 * 1024

export const CLIPPED_HEAD_BYTES = 8 * 1024

export function headAndTail(full: string, omittedLine: (omittedBytes: number) => string): string {
  const bytes = Buffer.from(full, 'utf8')
  if (bytes.length <= TOOL_RESULT_INLINE_LIMIT_BYTES) return full
  const reserved = Buffer.byteLength(omittedLine(bytes.length), 'utf8') + 2
  const head = bytes.subarray(0, CLIPPED_HEAD_BYTES).toString('utf8').replace(/�+$/, '')
  const tail = bytes.subarray(bytes.length - (TOOL_RESULT_INLINE_LIMIT_BYTES - CLIPPED_HEAD_BYTES - reserved)).toString('utf8').replace(/^�+/, '')
  return `${head}\n${omittedLine(bytes.length - Buffer.byteLength(head, 'utf8') - Buffer.byteLength(tail, 'utf8'))}\n${tail}`
}
