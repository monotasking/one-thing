import { create } from 'zustand'

/**
 * **Dock 瓦上那颗「有事等你」的点**(10-26 任务面立)。
 *
 * 瓦表(`stage/items.ts`)是静态声明,点说的是当下的事实 —— 与通知中心的未读点同一条判词(声明在表里,事实在别处,Dock 渲染时
 * 才把两者对上)。通知中心那颗点读的是通知存档;别的面要亮点时,由它自己的数据层在这里写一格 `setTileDot(瓦 id, 亮不亮)`,
 * Dock 只读这张表、不认识写的人是谁。今天写它的只有任务面(有流程走到「等你确认」时亮)。
 *
 * 寿命是这个进程的事实(任务面的观察者在连通之后起、整程活着),不是某一次挂载的;模块里只有这一只 store,不订推送、不起计时器,
 * 热更时旧实例连同它的订阅表一起丢掉,写的人在新模块实例上重新写一遍 —— 不需要 HMR dispose。
 */
interface TileDotsState {
  readonly dots: Readonly<Record<string, boolean>>
}

export const useTileDots = create<TileDotsState>(() => ({ dots: {} }))

/** 这块瓦亮不亮点。值没变不换引用(Dock 不白重渲)。 */
export function setTileDot(itemId: string, on: boolean): void {
  const dots = useTileDots.getState().dots
  if ((dots[itemId] === true) === on) return
  useTileDots.setState({ dots: { ...dots, [itemId]: on } })
}
