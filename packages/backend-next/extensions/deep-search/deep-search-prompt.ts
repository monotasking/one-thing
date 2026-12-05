export const DEEP_SEARCH_CONSUMER = {
  id: 'deep-search',
  label: '深搜',
  description: '多轮搜索与读页的研究子会话',
} as const

export const DEEP_SEARCH_MAX_TOOL_CALLS = 24
export const DEEP_SEARCH_MAX_RUN_MS = 180_000
export const DEEP_SEARCH_MAX_WAIT_MS = 200_000
