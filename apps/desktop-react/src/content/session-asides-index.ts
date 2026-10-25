/**
 * **会话叶旁边的东西,一行一样**(登记表在 `session-asides.tsx`,判词在它的文件头)。会话叶 import 这一只,
 * 加一样 = 这里多一行 import(那一样自己的模块里 `registerSessionAside`),会话叶一个字不动。
 */
// S4-b 笔 5b:项目会话右边的看板、线程会话顶上的「← 项目名」。
import '../expose/components/project-asides'

export { SessionAsideFrame } from './session-asides'
