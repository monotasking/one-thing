import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const TERMINAL_DEFAULT_COLS = 80
export const TERMINAL_DEFAULT_ROWS = 24
export const TERMINAL_MAX_SIZE = 1000
export const TERMINAL_REPLAY_MAX_CHARS = 1024 * 1024

export const terminalSchema = z.object({
  terminalId: z.string(),
  shell: z.string(),
  cwd: z.string(),
  pid: z.number(),
  cols: z.number(),
  rows: z.number(),
  startedAt: z.number(),
  status: z.enum(['running', 'exited']),
  exitCode: z.number().nullable(),
  signal: z.string().nullable(),
})

export type Terminal = z.infer<typeof terminalSchema>

export const terminalChunkSchema = z.object({ seq: z.number(), text: z.string() })

export type TerminalChunk = z.infer<typeof terminalChunkSchema>

export const terminalOutputSignalSchema = terminalChunkSchema.extend({ terminalId: z.string() })

export const terminalExitedSignalSchema = z.object({ terminalId: z.string(), exitCode: z.number().nullable(), signal: z.string().nullable() })

export const terminalDroppedSchema = z.object({ fromSeq: z.number(), toSeq: z.number() })

const size = z.number().int().positive().max(TERMINAL_MAX_SIZE)

const terminalInput = z.object({ terminalId: z.string().min(1) }).strict()

export const terminalContract = defineContract('terminal', '终端:用户自己用的终端(U47 A-4),不是 AI 的工具,不出权限卡。在一个目录里开用户的登录 shell,写入、改尺寸、关、列出;输出约 16ms 一批经信号 terminal.output 推出、每个终端带从 1 数的序号,另有按序号回放的查询给断线重连与新开的窗口补齐。终端不按空间分、不跟会话走(工作目录由开的人给);关掉(close)或后端退出才结束,界面断开、窗口关掉都不结束;后端重启后列表从空开始。', {
  commands: {
    open: {
      description: `开一个终端:在 cwd(绝对路径;不给就是用户的家目录)里起用户的登录 shell —— 后端环境里的 SHELL,没设时 macOS 用 /bin/zsh、别处 /bin/bash,带 -l,所以 PATH 与别的变量由用户自己的登录配置定;环境是后端进程的环境去掉拉起后端时加的 ELECTRON_RUN_AS_NODE 与 ONETHING_NEXT_*,TERM=xterm-256color、COLORTERM=truecolor,没有 bash 工具给模型设的 PAGER / GIT_PAGER。尺寸缺省 ${TERMINAL_DEFAULT_COLS} 列 × ${TERMINAL_DEFAULT_ROWS} 行,最大 ${TERMINAL_MAX_SIZE};答这个终端的一行`,
      input: z.object({ cwd: z.string().min(1).optional(), cols: size.optional(), rows: size.optional() }).strict(),
      output: terminalSchema,
    },
    write: {
      description: '往终端里写:键盘输入原样给(回车是 \\r,Ctrl-C 是 \\u0003);shell 已经退出答 TERMINAL_EXITED',
      input: terminalInput.extend({ data: z.string() }).strict(),
      output: z.object({ ok: z.literal(true) }),
    },
    resize: {
      description: '改终端尺寸(列 × 行),里面的程序收到 SIGWINCH;shell 已经退出答 TERMINAL_EXITED;答改后的一行',
      input: terminalInput.extend({ cols: size, rows: size }).strict(),
      output: terminalSchema,
    },
    close: {
      description: '关掉一个终端:shell 还在跑就先给它的进程组发 SIGHUP(交互 shell 照惯例把 SIGHUP 转给自己起的各个作业),3 秒还没退就整组 SIGKILL,等它退出;攒着的输出先发完,再从列表里拿掉。答最后那一行(status exited)',
      input: terminalInput,
      output: terminalSchema,
    },
  },
  queries: {
    list: {
      description: '列出开着的终端(含 shell 已经退出、还没 close 的),按开的先后',
      input: z.object({}).strict(),
      output: z.object({ items: z.array(terminalSchema) }),
    },
    replay: {
      description: `按序号回放输出:答 afterSeq(缺省 0)之后还留着的各批与此刻最新的序号 lastSeq(攒着没发的先发出去);每个终端只留最近约 ${TERMINAL_REPLAY_MAX_CHARS} 个字符(按 UTF-16 计,最新一批总留着),更早的整批丢掉 —— 要的那一段里有丢掉的,dropped 答丢的是第 fromSeq 到第 toSeq 批,没丢是 null。界面接法:先订事件流,再 replay,之后只认 seq 大于 lastSeq 的 terminal.output`,
      input: terminalInput.extend({ afterSeq: z.number().int().nonnegative().optional() }).strict(),
      output: z.object({ terminalId: z.string(), chunks: z.array(terminalChunkSchema), lastSeq: z.number(), dropped: terminalDroppedSchema.nullable() }),
    },
  },
  signals: {
    'terminal.output': { description: '终端的原始输出(带颜色与光标控制,原样),约 16ms 一批,每个终端的 seq 从 1 数、连续;不落账,掉线期间的用 replay 补', payload: terminalOutputSignalSchema, recover: 'replay' },
    'terminal.opened': { description: '开了一个终端', payload: terminalSchema, recover: 'list' },
    'terminal.exited': { description: 'shell 退出了(自己 exit 的,或被 close、后端退出杀掉的);它之前的输出都已经发出去;被信号杀掉时 exitCode 是 null', payload: terminalExitedSignalSchema, recover: 'list' },
    'terminal.closed': { description: '终端关掉了、从列表里拿掉了', payload: z.object({ terminalId: z.string() }), recover: 'list' },
  },
  errors: {
    TERMINAL_NOT_FOUND: '没有这个终端(关掉了,或后端重启过)',
    TERMINAL_EXITED: 'shell 已经退出,不能再写、改尺寸;要看输出用 replay,不要了就 close',
    CWD_NOT_FOUND: 'cwd 不是一个存在的目录的绝对路径',
  },
})

export type TerminalContract = typeof terminalContract
