import type { Hook } from '@hono/zod-validator'
import type { Env } from 'hono'
import { COMMON_ERRORS, ContractError } from '@onething/contract/contract-define'

export const invalidInput: Hook<unknown, Env, string, 'json'> = (result) => {
  if (!result.success) throw new ContractError('INVALID_INPUT', COMMON_ERRORS.INVALID_INPUT, result.error.issues)
}
