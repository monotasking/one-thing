import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const SPACE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/

export const DEFAULT_SPACE_ID = 'default'

export const spaceCardSchema = z.object({
  id: z.string(),
  name: z.string(),
  createdAt: z.number(),
  copiedFrom: z.string().nullable(),
  deleting: z.boolean(),
})

export type SpaceCard = z.infer<typeof spaceCardSchema>

export const spacesContract = defineContract('spaces', '空间:会话按空间分开,建时定下、不能挪,项目里的线程跟项目。后端没有「当前空间」:建会话、列会话的请求自己带 spaceId,别的请求带会话 id。列、建、改名、删;缺省空间 default 一直在,能改名、不能删。', {
  commands: {
    create: {
      description: '建一个空间,答它的卡片。id 不给就由后端生成;给的话只能是 1–128 个字母、数字、_ 或 -,和清单里的重了拒(SPACE_EXISTS,删完的空间的 id 可以再用)。name 去掉首尾空白后记下,空的拒(SPACE_NAME_EMPTY),名字可以和别的空间重。copyFrom 给了必须是清单里没在删的空间(SPACE_NOT_FOUND / SPACE_DELETING),记在卡片的 copiedFrom 上。顺序:先删掉 spaces/<id>/ 下可能的残留;给了 copyFrom 就按登记顺序把各类按空间分的内容拷过来(会话从来不拷;设置拷按空间的节,全局节不动),之后两边互不影响,不给就是空白开始(按空间的节全是缺省值);再按登记顺序把各类内容在这个空间打开;都成了才写进清单。中途哪一步失败答 SPACE_CREATE_FAILED(details 写哪一类、哪一步 copy / open、为什么):已经拷的、打开的按登记的逆序清掉,spaces/<id>/ 删掉,清单里没有它,同一个 id 可以再建',
      input: z.strictObject({ name: z.string(), id: z.string().regex(SPACE_ID_PATTERN).optional(), copyFrom: z.string().min(1).optional() }),
      output: spaceCardSchema,
    },
    rename: {
      description: '改空间的名字:去掉首尾空白后记下,答改完的卡片;空的拒(SPACE_NAME_EMPTY),和现在一样不写盘。缺省空间也能改名;正在删的不能改(SPACE_DELETING)',
      input: z.strictObject({ spaceId: z.string().min(1), name: z.string() }),
      output: spaceCardSchema,
    },
    delete: {
      description: '删一个空间,连它的会话一起删。顺序:先把它在清单上标成 deleting 并写盘(从这一刻起往里建会话、拿它复制、改名都答 SPACE_DELETING);再按登记的逆序清各类按空间分的内容:它每个没删的会话按 session.delete 的路子软删 —— 项目里的线程先于项目,正在跑的轮以 user 中止、排着队的轮不再起、后台命令整组杀掉、工具的临时目录删掉,账本与文件照旧留在盘上;它的设置关掉;最后删掉 spaces/<id>/ 整个目录(按空间的设置文件在里面);都删完才从清单里去掉,答 { deleted: true }。中途哪一步失败答 SPACE_DELETE_INCOMPLETE(details 写哪一步、为什么):空间留在清单里、卡片 deleting: true,已删的会话不回来,没删到的照旧在;再删一次从没删完的接着删。后端重启时没删完的也照旧标着 deleting,等再删一次。同一个空间正在删时再删,等的是同一次删除。缺省空间删不掉(DEFAULT_SPACE_UNDELETABLE)',
      input: z.strictObject({ spaceId: z.string().min(1) }),
      output: z.object({ deleted: z.literal(true) }),
    },
  },
  queries: {
    list: {
      description: '空间清单:缺省空间 default 排第一,其余按建立先后。每张卡片:id、名字、建立时刻、从哪个空间复制来(copiedFrom,空白开始的是 null)、是不是正在删(deleting;删到一半失败的、后端重启时还没删完的也是 true)',
      input: z.object({}),
      output: z.array(spaceCardSchema),
    },
  },
  signals: {},
  errors: {
    SPACE_NOT_FOUND: '清单里没有这个空间(删完的也不在了)',
    SPACE_EXISTS: '这个 id 的空间已经有了;不给 id 就由后端生成',
    SPACE_ID_INVALID: '空间 id 只能是 1–128 个字母、数字、_ 或 -;不给 id 就由后端生成',
    SPACE_NAME_EMPTY: '空间名字去掉首尾空白后是空的',
    SPACE_DELETING: '这个空间正在删(或上次没删完,卡片上 deleting: true):不能往里建会话、不能改名、不能拿来复制;再删一次接着删',
    DEFAULT_SPACE_UNDELETABLE: '缺省空间 default 不能删(能改名)',
    SPACE_CREATE_FAILED: '建空间中途有一步失败(拷或打开某一类按空间分的内容):留下的已清掉,清单里没有它,可以再建',
    SPACE_DELETE_INCOMPLETE: '删空间中途有一步失败:空间留在清单里标着 deleting,已删的会话不回来;再删一次从没删完的接着删',
  },
})

export type SpacesContract = typeof spacesContract
