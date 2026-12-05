/**
 * **页面上此刻在场的消息锚点:id → 节点**。
 *
 * 聊天区每一行账本消息外框上挂 `data-message-id`,这是「落到某条消息」与
 * 聊天区之间**唯一**的 DOM 接缝。检索面点一条正文命中时,要滚到的那一行
 * 可能刚被窗口扩出来 —— 所以这一步**现扫**:它一次点击才跑一次(不在每帧的
 * 路上),而现扫是它最直白的正确答案。
 */
export function scanAnchorNodes(container: HTMLElement): Map<string, HTMLElement> {
  const map = new Map<string, HTMLElement>()
  for (const node of container.querySelectorAll<HTMLElement>('[data-message-id]')) {
    const id = node.getAttribute('data-message-id')
    if (id) map.set(id, node)
  }
  return map
}
