/**
 * 「拿 Electron 当 node 跑一只后台进程」该用哪个可执行文件(10-09,用户报「Dock 上一个是客户端、一个是 backend,
 * 不希望 backend 在 Dock 里被看到」)。
 *
 * macOS 上 Electron 主程序(`X.app/Contents/MacOS/X`)就算带着 `ELECTRON_RUN_AS_NODE=1` 起,LaunchServices 也按
 * `X.app` 的 Info.plist 把它登记成一个前台应用(`lsappinfo` 里 `type="Foreground"`),于是 Dock 上多一枚图标。
 * Electron 自带的 Helper(`X.app/Contents/Frameworks/X Helper.app/Contents/MacOS/X Helper`)是同一只二进制的另一份
 * 包装,Info.plist 写着 `LSUIElement = true`(不进 Dock、不进 ⌘Tab);`RunAsNode` 保险丝对它同样生效,原生模块 ABI
 * 一样。VS Code 这类 Electron 应用跑后台 node 进程用的就是它。所以桌面拉起后端、CLI 借装好的 app 拉起后端,
 * 一律经这里换成 Helper;后端自己再起的子进程(ACP 的工具桥用 `process.execPath`)随之也是 Helper。
 *
 * 别的平台没有 Dock,原样返回。Helper 不在(拆过的包、非 Electron 的执行文件)也原样返回 —— 多一枚图标是小事,
 * 起不来是大事。纯字符串运算,判「在不在」由调用方递进来(这里不许引 node)。
 */
export function electronNodeHelperPath(
	execPath: string,
	platform: string,
	exists: (candidate: string) => boolean,
): string {
	if (platform !== "darwin") return execPath;
	const match = /^(.*\/)([^/]+)\.app\/Contents\/MacOS\/([^/]+)$/.exec(execPath);
	if (!match) return execPath;
	const [, root, bundle, executable] = match;
	const helper = `${root}${bundle}.app/Contents/Frameworks/${executable} Helper.app/Contents/MacOS/${executable} Helper`;
	return exists(helper) ? helper : execPath;
}
