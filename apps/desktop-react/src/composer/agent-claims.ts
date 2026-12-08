import type { ACPSessionOption } from '@shared/ipc/acp'
import type { AcpSessionState } from '@shared/contracts/acp'


export type AgentModeClaim =
  | { kind: 'option'; option: ACPSessionOption; name: string; settable: true }
  | { kind: 'modes'; current: string; name: string; settable: false }

export interface AgentClaims {
  model: ACPSessionOption | null
  thought: ACPSessionOption | null
  mode: AgentModeClaim | null
  rest: ACPSessionOption[]
}

export function choiceNameOf(option: ACPSessionOption): string {
  return option.choices.find((choice) => choice.value === option.currentValue)?.name ?? option.currentValue
}

function isSelect(option: ACPSessionOption): boolean {
  return option.type !== 'boolean'
}

export function claimAgentOptions(
  options: readonly ACPSessionOption[],
  modes?: AcpSessionState['modes'],
): AgentClaims {
  let model: ACPSessionOption | null = null
  let thought: ACPSessionOption | null = null
  let modeOption: ACPSessionOption | null = null
  const rest: ACPSessionOption[] = []
  for (const option of options) {
    if (isSelect(option) && option.category === 'model' && !model) model = option
    else if (isSelect(option) && option.category === 'thought_level' && !thought) thought = option
    else if (isSelect(option) && option.category === 'mode' && !modeOption) modeOption = option
    else rest.push(option)
  }
  let mode: AgentModeClaim | null = null
  if (modeOption) {
    mode = { kind: 'option', option: modeOption, name: choiceNameOf(modeOption), settable: true }
  } else if (modes?.current) {
    const found = modes.available.find((entry) => entry.id === modes.current)
    mode = { kind: 'modes', current: modes.current, name: found?.name ?? modes.current, settable: false }
  }
  return { model, thought, mode, rest }
}

export function claimsOfState(state: AcpSessionState | null): AgentClaims | null {
  return state ? claimAgentOptions(state.configOptions, state.modes) : null
}
