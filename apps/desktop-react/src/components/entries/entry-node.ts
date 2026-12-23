const PREFIX = 'entry:'

export const entryNodeId = (itemId: string): string => `${PREFIX}${itemId}`

export const itemIdOfEntryNode = (nodeId: string): string => nodeId.slice(PREFIX.length)

export const isEntryNode = (nodeId: string): boolean => nodeId.startsWith(PREFIX)
