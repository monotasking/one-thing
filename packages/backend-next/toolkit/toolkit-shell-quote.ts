export const SHELL_COMMAND_URL_ENV = 'ONETHING_COMMAND_URL'
export const SHELL_COMMAND_PASS_ENV = 'ONETHING_COMMAND_PASS'
export const ANSWERS = 'answers'
export const STARTS_PROGRAM = 'starts-program'

export function shellQuoted(word: string): string {
  return `'${word.replaceAll("'", "'\\''")}'`
}
