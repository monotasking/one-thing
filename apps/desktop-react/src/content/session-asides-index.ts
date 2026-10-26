/**
 * **会话叶旁边的东西,一行一样**(登记表在 `session-asides.tsx`,判词在它的文件头)。会话叶 import 这一只,
 * 加一样 = 这里多一行 import(那一样自己的模块里 `registerSessionAside`),会话叶一个字不动。
 */
// S4-b 笔 5b → 10-25 方案一:项目会话右边那条能收没的抽屉(看板 + 就地看线程)、顶带右端的开关、主聊天里的线程工具卡。
import '../expose/components/project-asides'
// 10-26:聊天右边那条「上下文明细」抽屉(读数环 →「明细」开出来)。
import './session-context/session-context-asides'

export { SessionAsideFrame, SessionAsideToggles } from './session-asides'
