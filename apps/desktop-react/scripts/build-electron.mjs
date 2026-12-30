#!/usr/bin/env node
/**
 * 把 `electron/{main,preload}.ts` 打成 `dist-electron/{main,preload}.cjs`。
 *
 * **选型**:esbuild 直调,不上 electron-vite。这个壳的 main 侧只有三个文件、
 * 不需要 HMR;electron-vite 会顺带把渲染层的构建也接管过去,而渲染层这边已经是
 * 一份好好的纯 vite 配置(它同时还服务 vitest)。两条链各管一半、互不打扰,
 * 是这个自包含小壳最省的一种。
 *
 * 产物是 **CJS**(`.cjs`):preload 只能是 CJS,main 也跟着走同一种格式,
 * `__dirname` 因此直接可用,不必再补 ESM 的 `fileURLToPath` 仪式。
 *
 * ── A1-a(2026-08-31):main 侧从「薄壳」变成「装了 backend 的壳」 ──────────
 * (第④步批 2b 起 main 侧不再装配后端、只对 `@onething/backend` 引日志一族;整棵后端 inline 进的是
 * 第五次 `build()` 产出的 `backend.cjs`。下面四件对两份产物同样成立,所以留在同一份配方里。)
 * 当年 `electron/main.ts` import `@onething/backend`,于是整棵 core/runtime/backend
 * 被 inline 进这一个 bundle(~10MB)。这条链因此多出四件事,每一件都是**不做就
 * 运行时炸**的那种,不是优化:
 *
 *  ① `?raw` loader —— 产品层有 7 处 `import x from './y.md?raw'`(music/radio-render、
 *     goals/render、toolkit/builtin/variable,那是 vite 的语法,
 *     esbuild 不认。这里补一个 12 行插件把它读成字符串。
 *
 *  ② `import.meta.url` 的 CJS 替身 —— `terminal/terminal-pty-backend.ts:46` 与
 *     `voice/kws/voice-kws-engine.ts` 顶层就是 `createRequire(import.meta.url)`。
 *     CJS 产物里 `import.meta` 不存在,esbuild 会把它降成 `{}`,于是
 *     `createRequire(undefined)` 抛 ERR_INVALID_ARG_VALUE —— 而且是**模块求值期**
 *     抛,整只 bundle 一起死。banner 里现算一个 `file://` 的 __filename 顶上。
 *
 *  ③ 原生与延迟加载模块 external —— 打进 bundle 会得到找不到二进制的假副本。
 *     `node-pty` 是真触达的(终端工具);`sherpa-onnx-node`(语音)今天在导入图里
 *     不可达,列在这里是零成本的护栏:哪天有人把它接进来,得到的是「模块没装」的
 *     诚实报错,而不是一次静默的错误绑定。
 *     (2026-09-03:`better-sqlite3` 整体退役,这一行随之删掉 —— 护栏只护还存在的包。)
 *     检索重建 S7 加了两个,各有各的理由:`sqlite-vec` 要在运行时按平台
 *     `require.resolve` 出那份 `vec0.dylib`(打进 bundle 就找不着平台子包了);
 *     `@huggingface/transformers` 是**动态 import** 的(开关不打开就不加载),
 *     inline 进来会把 wasm 后端拖进每一份产物的启动路径,那正是要躲的事。
 *
 *  ④ `@shared` alias —— `@onething/*` 三个包都是真 workspace 包(走各自
 *     package.json 的 exports,node 原生解析得到),不需要 alias;`@shared` 不是
 *     包,只是 `packages/shared` 这棵树,所以要这一行。
 * ──────────────────────────────────────────────────────────────────────
 */
import { build } from 'esbuild'
import { buildComputerHelper } from './build-computer-helper.mjs'
import { copyFile, mkdir, readdir, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = path.resolve(appRoot, '../..')

/**
 * ①:`import text from './x.md?raw'` → 一个导出字符串的模块。
 * 只认 `?raw`,别的 query 一律不接(不接 = esbuild 照旧报错,不是静默降级)。
 */
const rawLoaderPlugin = {
  name: 'onething-raw-loader',
  setup(build) {
    build.onResolve({ filter: /\?raw$/ }, args => ({
      path: path.resolve(args.resolveDir, args.path.slice(0, -'?raw'.length)),
      namespace: 'onething-raw',
    }))
    build.onLoad({ filter: /.*/, namespace: 'onething-raw' }, async args => ({
      contents: await readFile(args.path, 'utf-8'),
      loader: 'text',
    }))
  },
}

/**
 * 这个壳 main 侧的 esbuild 配方。冒烟脚本(scripts/smoke-core-boot.mjs)用**同一份**
 * 打它的探针 —— 冒烟验的必须是真配方,不是一份长得像的抄件。
 *
 * `nodeShims`(默认 true)= 上不上 ② 那个 `import.meta.url` 替身。
 * **preload 必须传 false**:preload 跑在 Electron 的 sandbox 上下文里,那里
 * **没有 `__filename`**。banner 是模块的第一行,于是它成了 preload 的第一句崩溃 ——
 * 症状不是「preload 里某个功能坏了」,而是整只 preload 加载失败、
 * `window.onethingHost` 根本不存在,渲染层拿不到宿主连接。
 * (这条是本批真踩出来的:gate:connect 路径一在「渲染层完成一次 RPC 往返」上超时,
 * 主进程侧一切正常,错全在 preload。)
 */
export function shellEsbuildOptions({ entryPoints, outdir, nodeShims = true }) {
  return {
    entryPoints,
    outdir,
    outExtension: { '.js': '.cjs' },
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    sourcemap: true,
    // ③ electron 本体由运行时提供;node: 内建同理;原生模块见文件头。
    // macOS workspace watching loads this optional N-API package at runtime;
    // bundling its JS would detach the relative fsevents.node resource.
    external: ['electron', 'node-pty', 'sherpa-onnx-node', 'sqlite-vec', '@huggingface/transformers', 'fsevents'],
    // ② 见文件头。banner 现算一次,define 把每个 import.meta.url 指过去。
    ...(nodeShims
      ? {
        banner: {
          js: "const __importMetaUrl = require('node:url').pathToFileURL(__filename).href;",
        },
        define: { 'import.meta.url': '__importMetaUrl' },
      }
      : {}),
    // ④ `@shared` 不是包,是一棵树。
    alias: { '@shared': path.join(repoRoot, 'packages/shared') },
    plugins: [rawLoaderPlugin],
    logLevel: 'info',
  }
}

const invokedDirectly = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

/**
 * 检索索引 Worker 的入口(检索重建 S3b,`docs/design/search-index-2026-09.md` §3
 * 末行:「每个宿主的构建配方各加一个 Worker 入口,产物与宿主入口同目录」)。
 *
 * 三个宿主(React 主进程 / CLI / server)各出一份 `search-worker.cjs`,**都与自己
 * 的宿主入口同目录** —— 装配层就是靠这条纪律按 `import.meta.url` 往旁边找的
 * (`packages/backend/search/search-worker.ts`)。所以这个常量在这里、被三份配方
 * 共用,而不是三处各写一个字符串。
 *
 * 它与 main 同一份 `shellEsbuildOptions`:node 平台、CJS、原生模块 external。
 * `node:sqlite` 是内建模块,esbuild 的 node 平台自动 external,不必列。
 */
export const SEARCH_WORKER_ENTRY = 'packages/backend/search/index/search-index-worker.ts'
export const SEARCH_WORKER_NAME = 'search-worker'

export function searchWorkerEsbuildOptions({ outdir, repoRoot: root }) {
  return shellEsbuildOptions({
    entryPoints: { [SEARCH_WORKER_NAME]: path.join(root, SEARCH_WORKER_ENTRY) },
    outdir,
  })
}

/**
 * ACP 宿主工具面的 stdio 桥(ACP A4-a,`docs/design/acp-integration-2026-09.md` §3.6)。
 *
 * 与 `search-worker.cjs` **同一条规矩**:三份配方各出一份 `acp-mcp-bridge.cjs`,永远落在
 * 宿主入口旁边(装配层按 `import.meta.url` 往旁边找,`packages/backend/acp/
 * mcp-bridge-path.ts`),打包时 asarUnpack(它是被 agent 当子进程起的一个**真文件**,
 * `ELECTRON_RUN_AS_NODE=1` 起出来的 node 环境没有 asar 补丁)。
 *
 * 同一份 `shellEsbuildOptions`:node 平台、CJS。它只吃 `@modelcontextprotocol/server`
 * 与 node 内建,一个原生模块都不碰 —— 所以同一份产物在系统 Node 与 Electron-as-node 下
 * 都跑得起来(N-API 那条法在这里无从咬起)。
 */
export const ACP_MCP_BRIDGE_ENTRY = 'packages/backend/acp/mcp-bridge/acp-mcp-bridge-entry.ts'
export const ACP_MCP_BRIDGE_NAME = 'acp-mcp-bridge'

export function acpMcpBridgeEsbuildOptions({ outdir, repoRoot: root }) {
  return shellEsbuildOptions({
    entryPoints: { [ACP_MCP_BRIDGE_NAME]: path.join(root, ACP_MCP_BRIDGE_ENTRY) },
    outdir,
  })
}

/**
 * 不带界面的后端进程(第④步批 2a,`docs/design/two-process-2026-10.md` §2.3 第 4 条)。
 *
 * 同一只进程入口 `backend-standalone-main.ts` 有两份产物:`server:build` 用 vite 打的 `dist/server/main.js`
 * (系统 Node 跑,`server:start` 与真机门用),和这里用主进程同一份 esbuild 配方打的 `dist-electron/backend.cjs`
 * —— 批 2b 起桌面用 Electron 二进制 + `ELECTRON_RUN_AS_NODE=1` 拉起它(决策 D1),所以它要与 `main.cjs`
 * 同一套 external、同一个 `import.meta.url` 替身。它落在 `dist-electron/`,于是「Worker 与 ACP 桥落在宿主入口
 * 旁边」那条纪律不用动:`search-worker.cjs` / `acp-mcp-bridge.cjs` 正好就在它旁边。打包时 asarUnpack
 * (子进程入口要真路径)。批 2b 起桌面拉起它(`electron/backend-process.ts`),`gate:backend-process` 也跑它。
 */
export const BACKEND_ENTRY = 'packages/backend/backend-standalone-main.ts'
export const BACKEND_NAME = 'backend'

export function backendEsbuildOptions({ outdir, repoRoot: root }) {
  return shellEsbuildOptions({
    entryPoints: { [BACKEND_NAME]: path.join(root, BACKEND_ENTRY) },
    outdir,
  })
}

/**
 * **新后端**(重写线 S4-a,`docs/design/rewrite-2026-10/schedule.md` §5;决策 U43 / U44):`backend-next.cjs`,开关
 * `ONETHING_BACKEND_NEXT=1` 时桌面拉起的就是它(`electron/backend-next-profile.ts`)。与 `backend.cjs` 同一份
 * `shellEsbuildOptions`(node 平台、CJS、`import.meta.url` 替身、`node-pty` external —— 它随旧终端已经在
 * `asarUnpack` 里,新后端运行时 `import('node-pty')` 从 `dist-electron/` 往上找到同一份),所以运行时不需要 tsx。
 *
 * 不能进包的只有命令解析那两只 wasm(`web-tree-sitter` 的运行时与 `tree-sitter-bash` 的语法)。**拷哪几只不在这里抄**:
 * 新后端的解析器模块自己交出 `BASH_PARSER_WASM`(包说明符表),这里经 tsx 读那张表、按说明符解析出真文件、拷到
 * `backend-next.cjs` 旁边;解析器在运行时也按同一张表找文件,先找「自己旁边」(打包后就是这里拷的那份),
 * 找不到再按包解析(dev 下的 node_modules)。`dist-electron/**` 整个在 `asarUnpack` 里,所以打包态旁边那份是真文件。
 * 新后端今天没有独立线程入口(唯一的 Worker 在只给测试用的 `word-index` 扩展里,不进内置名册,也就不进这份包)。
 */
export const BACKEND_NEXT_ENTRY = 'packages/backend-next/backend-standalone-main.ts'
export const BACKEND_NEXT_NAME = 'backend-next'
export const BACKEND_NEXT_COMMAND_ENTRY = 'packages/backend-next/toolkit/toolkit-shell-command-launcher.ts'
export const BACKEND_NEXT_COMMAND_NAME = 'backend-next-command'
const BACKEND_NEXT_PARSER_MODULE = 'packages/backend-next/toolkit/tools/toolkit-tool-bash-grammar.ts'
const BACKEND_NEXT_TEXTS_MODULE = 'packages/backend-next/extension/extension-texts.ts'
const BACKEND_NEXT_DIR = 'packages/backend-next'
const BACKEND_NEXT_TEXTS_SKIPPED_DIRS = new Set(['__tests__', '__fixtures__', 'node_modules'])

export function backendNextEsbuildOptions({ outdir, repoRoot: root }) {
  return shellEsbuildOptions({
    entryPoints: { [BACKEND_NEXT_NAME]: path.join(root, BACKEND_NEXT_ENTRY), [BACKEND_NEXT_COMMAND_NAME]: path.join(root, BACKEND_NEXT_COMMAND_ENTRY) },
    outdir,
  })
}

export const EXTENSION_RUNTIME_DIR_NAME = 'extension-runtime'

export async function buildExtensionRuntime({ outdir, repoRoot: root }) {
  const contracts = (await readdir(path.join(root, 'packages/contract'))).filter(name => name.endsWith('.ts') && !name.endsWith('.d.ts')).map(name => name.slice(0, -'.ts'.length))
  const runtimeDir = path.join(outdir, EXTENSION_RUNTIME_DIR_NAME)
  await rm(runtimeDir, { recursive: true, force: true })
  await build({
    entryPoints: {
      'extension-sdk-run': path.join(root, 'packages/extension-sdk/extension-sdk-run.ts'),
      'provided/@onething/extension-sdk': path.join(root, 'packages/extension-sdk/extension-sdk.ts'),
      'provided/zod': 'zod',
      ...Object.fromEntries(contracts.map(name => [`provided/@onething/contract/${name}`, path.join(root, `packages/contract/${name}.ts`)])),
    },
    outdir: runtimeDir,
    outExtension: { '.js': '.mjs' },
    chunkNames: 'chunks/[name]-[hash]',
    bundle: true,
    splitting: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
    logLevel: 'warning',
  })
}

export async function copyBackendNextAssets({ outdir, repoRoot: root }) {
  await buildExtensionRuntime({ outdir, repoRoot: root })
  const parserModule = path.join(root, BACKEND_NEXT_PARSER_MODULE)
  const { tsImport } = await import('tsx/esm/api')
  const { BASH_PARSER_WASM } = await tsImport(pathToFileURL(parserModule).href, import.meta.url)
  const resolveFromParser = createRequire(parserModule)
  const copied = []
  await mkdir(outdir, { recursive: true })
  for (const specifier of Object.values(BASH_PARSER_WASM)) {
    const name = path.posix.basename(specifier)
    await copyFile(resolveFromParser.resolve(specifier), path.join(outdir, name))
    copied.push(name)
  }
  const { BUNDLED_TEXTS_DIR } = await tsImport(pathToFileURL(path.join(root, BACKEND_NEXT_TEXTS_MODULE)).href, import.meta.url)
  const textsOut = path.join(outdir, BUNDLED_TEXTS_DIR)
  await rm(textsOut, { recursive: true, force: true })
  const backendNextDir = path.join(root, BACKEND_NEXT_DIR)
  for (const relative of await backendNextTexts(backendNextDir, '')) {
    await mkdir(path.join(textsOut, path.dirname(relative)), { recursive: true })
    await copyFile(path.join(backendNextDir, relative), path.join(textsOut, relative))
    copied.push(path.posix.join(BUNDLED_TEXTS_DIR, relative.split(path.sep).join('/')))
  }
  return copied
}

async function backendNextTexts(base, relative) {
  const found = []
  for (const entry of await readdir(path.join(base, relative), { withFileTypes: true })) {
    const child = path.join(relative, entry.name)
    if (entry.isDirectory() && !BACKEND_NEXT_TEXTS_SKIPPED_DIRS.has(entry.name)) found.push(...await backendNextTexts(base, child))
    else if (entry.isFile() && entry.name.endsWith('.md')) found.push(child)
  }
  return found
}

if (invokedDirectly) {
  // 三次调用而不是一个 entryPoints 表:main 与 preload 跑在**两种不同的运行时**里
  // (node 上下文 vs Electron sandbox),而 banner/define 是整份配置级的开关,
  // 没法只对其中一个入口生效。见 `nodeShims` 的注释。
  //
  // `--outdir=<目录>` **只给真机门用**(S4-b 笔 2):门要拿带着工作区改动的主进程去跑,又不许覆盖用户正在用的
  // `dist-electron/`(用户开着的桌面重启后端时读的就是它)。缺省照旧是 `dist-electron/`。
  const outdirFlag = process.argv.find(arg => arg.startsWith('--outdir='))
  const outdir = outdirFlag ? path.resolve(outdirFlag.slice('--outdir='.length)) : path.join(appRoot, 'dist-electron')
  await build(shellEsbuildOptions({
    entryPoints: { main: path.join(appRoot, 'electron/main.ts') },
    outdir,
  }))
  await build(shellEsbuildOptions({
    entryPoints: { preload: path.join(appRoot, 'electron/preload.ts') },
    outdir,
    nodeShims: false,
  }))
  // 第三个入口:检索索引 Worker(见上面那段注释)。
  await build(searchWorkerEsbuildOptions({ outdir, repoRoot }))
  // 第四个入口:ACP 宿主工具面的 stdio 桥(见上面那段注释)。
  await build(acpMcpBridgeEsbuildOptions({ outdir, repoRoot }))
  // 第五个入口:不带界面的后端进程(见上面那段注释)。
  await build(backendEsbuildOptions({ outdir, repoRoot }))
  // 第六个入口:新后端,连同它旁边那两只 wasm(见上面那段注释)。
  await build(backendNextEsbuildOptions({ outdir, repoRoot }))
  await copyBackendNextAssets({ outdir, repoRoot })
  // 新后端的电脑操控驱动 onething-computer(Swift),放在 backend-next.cjs 旁边;不是 macOS 或没有 Swift 时跳过。
  await buildComputerHelper({ outdir, repoRoot })
}
