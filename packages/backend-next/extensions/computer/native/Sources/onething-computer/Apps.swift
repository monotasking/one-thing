import AppKit
import Darwin
import ComputerCore
import CoreGraphics
import Foundation

/// 列 app、列窗口。正在运行的取 NSWorkspace 里的普通 app(有 Dock 图标的那种);没运行的取几个应用目录里的 .app。
enum Apps {
    static let folders = ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities", NSHomeDirectory() + "/Applications"]

    static func running() -> [AppRow] {
        NSWorkspace.shared.runningApplications
            .filter { $0.activationPolicy == .regular }
            .map { app -> AppRow in
                let fileName = app.bundleURL?.deletingPathExtension().lastPathComponent
                return AppRow(name: app.localizedName ?? fileName ?? app.bundleIdentifier ?? "?", bundleId: app.bundleIdentifier, pid: app.processIdentifier, otherNames: fileName.map { [$0] } ?? [])
            }
    }

    static func installed() -> [AppRow] {
        let files = FileManager.default
        var rows: [AppRow] = []
        for folder in folders {
            guard let names = try? files.contentsOfDirectory(atPath: folder) else { continue }
            for name in names where name.hasSuffix(".app") {
                let path = (folder as NSString).appendingPathComponent(name)
                let fileName = String(name.dropLast(4))
                var display = files.displayName(atPath: path)
                if display.hasSuffix(".app") { display = String(display.dropLast(4)) }
                rows.append(AppRow(name: display, bundleId: Bundle(path: path)?.bundleIdentifier, pid: nil, otherNames: [fileName], path: path))
            }
        }
        return rows
    }

    static func all() -> [AppRow] {
        mergeApps(running: running(), installed: installed())
    }

    static func list() -> [String: Any] {
        ["apps": all().map { ["name": $0.name, "bundleId": nullable($0.bundleId), "running": $0.running] as [String: Any] }]
    }

    /// 按名字找到一个正在运行的 app;找不到或没运行时抛对应的错。
    ///
    /// NSWorkspace 的运行中列表要等主线程的事件循环处理完「有 app 启动了」的通知才更新,刚 `open -a` 起来的 app
    /// 头一两秒可能还不在里面(实测:计算器刚打开,look 答「没在运行」)。所以列表里没有它时,再直接问系统一次:
    /// 先按 bundle id 问,再按 .app 的路径对每个进程的可执行文件。
    static func runningApp(_ wanted: String) throws -> AppRow {
        let known = findApp(all(), wanted: wanted)
        if let known, let pid = known.pid { return withWindows(known, pid: pid) }
        if let fresh = justStarted(wanted: wanted, known: known) { return fresh }
        guard let known else { throw ComputerError("app_not_found", "找不到 app「\(wanted)」") }
        throw ComputerError("app_not_running", "\(known.name) 没在运行")
    }

    /// 同一个 app 有两个进程(同一个 bundle id)时,运行中列表按 bundle id 去重只留一个,留下的可能是没有窗口的那个。
    /// 12-28 用户实测 Discord:先开出「Discord Updater」,之后系统窗口表里已经有主窗口「Friends - Discord」,look 仍一直答
    /// 「没有能操作的窗口」(按进程号筛窗口表筛不到)。最可能是拿到的进程不是开主窗口的那个(推断,真机上还没证实)。
    /// 这个进程一扇能操作的窗口都没有时,换成同一个 bundle id、或可执行文件在同一只 .app 里、有窗口的那个进程。
    static func withWindows(_ row: AppRow, pid: pid_t) -> AppRow {
        let rows = allWindows()
        func hasWindow(_ owner: pid_t) -> Bool { !usableWindows(rows.filter { $0.pid == owner }.map { $0.row }).isEmpty }
        guard !hasWindow(pid) else { return row }
        var others: [pid_t] = []
        if let bundleId = row.bundleId {
            others += NSRunningApplication.runningApplications(withBundleIdentifier: bundleId).filter { !$0.isTerminated }.map(\.processIdentifier)
        }
        // 运行中列表也可能还没跟上新进程(见 runningApp 的说明):再按 .app 路径扫一遍进程。
        if let bundlePath = NSRunningApplication(processIdentifier: pid)?.bundleURL?.path ?? row.path {
            others += pidsRunning(inside: bundlePath)
        }
        guard let other = others.first(where: { $0 != pid && hasWindow($0) }) else { return row }
        return row.withPid(other, name: NSRunningApplication(processIdentifier: other)?.localizedName)
    }

    /// 运行中列表还没跟上的那个 app:按 bundle id 问 NSRunningApplication,再按路径扫进程。都没有就是真没在运行。
    static func justStarted(wanted: String, known: AppRow?) -> AppRow? {
        let looksLikeId = wanted.contains(".") && !wanted.contains(" ")
        for id in [known?.bundleId, looksLikeId ? wanted : nil].compactMap({ $0 }) {
            if let app = NSRunningApplication.runningApplications(withBundleIdentifier: id).first(where: { !$0.isTerminated }) {
                let row = known ?? AppRow(name: app.localizedName ?? id, bundleId: id, pid: nil)
                return row.withPid(app.processIdentifier, name: app.localizedName)
            }
        }
        guard let known, let bundlePath = known.path, let pid = pidRunning(inside: bundlePath) else { return nil }
        return known.withPid(pid, name: NSRunningApplication(processIdentifier: pid)?.localizedName)
    }

    /// 可执行文件在这只 .app 里面的第一个进程。
    static func pidRunning(inside bundlePath: String) -> pid_t? {
        pidsRunning(inside: bundlePath).first
    }

    /// 可执行文件在这只 .app 里面的全部进程(Electron 的 Helper 也在里面,它们没有窗口,挑的人自己按窗口筛)。
    static func pidsRunning(inside bundlePath: String) -> [pid_t] {
        let count = proc_listallpids(nil, 0)
        guard count > 0 else { return [] }
        var pids = [pid_t](repeating: 0, count: Int(count) + 32)
        let filled = proc_listallpids(&pids, Int32(pids.count * MemoryLayout<pid_t>.size))
        guard filled > 0 else { return [] }
        var buffer = [CChar](repeating: 0, count: 4 * 1024)
        var found: [pid_t] = []
        for pid in pids.prefix(Int(filled)) where pid > 0 {
            guard proc_pidpath(pid, &buffer, UInt32(buffer.count)) > 0 else { continue }
            if isInsideBundle(executable: String(cString: buffer), bundlePath: bundlePath) { found.append(pid) }
        }
        return found
    }

    /// 这个进程是不是刚启动(10 秒内,或还没启动完):它可能还没开出第一扇窗口,look 值得等一会儿。
    static func justLaunched(pid: pid_t) -> Bool {
        guard let app = NSRunningApplication(processIdentifier: pid) else { return true }
        if !app.isFinishedLaunching { return true }
        guard let launched = app.launchDate else { return false }
        return Date().timeIntervalSince(launched) < 10
    }

    /// 这个进程的全部窗口,前面的在上层。标题要有屏幕录制权限才读得到,没有时是空字符串。
    static func windows(pid: pid_t) -> [WindowRow] {
        allWindows().filter { $0.pid == pid }.map { $0.row }
    }

    /// 屏上全部 app 的窗口,前面的在上层;判断一扇窗口有没有被别的窗口盖住时要它。
    static func allWindows() -> [(pid: pid_t, row: WindowRow)] {
        guard let info = CGWindowListCopyWindowInfo([.optionAll, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return [] }
        return info.compactMap { row -> (pid: pid_t, row: WindowRow)? in
            guard let owner = (row[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value,
                  let number = (row[kCGWindowNumber as String] as? NSNumber)?.uint32Value,
                  let boundsDict = row[kCGWindowBounds as String] as? NSDictionary,
                  let bounds = CGRect(dictionaryRepresentation: boundsDict as CFDictionary)
            else { return nil }
            let window = WindowRow(
                id: number,
                title: row[kCGWindowName as String] as? String ?? "",
                x: Double(bounds.origin.x),
                y: Double(bounds.origin.y),
                width: Double(bounds.size.width),
                height: Double(bounds.size.height),
                onScreen: (row[kCGWindowIsOnscreen as String] as? NSNumber)?.boolValue ?? false,
                layer: (row[kCGWindowLayer as String] as? NSNumber)?.intValue ?? 0
            )
            return (owner, window)
        }
    }

    /// 这扇窗口此刻是不是被别的 app 的窗口整个盖住(近似,见 windowIsCovered)。
    static func covered(_ window: WindowRow) -> Bool {
        let rows = allWindows()
        guard let at = rows.firstIndex(where: { $0.row.id == window.id }) else { return false }
        return windowIsCovered(window, above: rows.prefix(at).map { $0.row })
    }

    private static let electronLock = NSLock()
    private static var electronByPid: [pid_t: Bool] = [:]

    /// 这个进程是不是 Electron 做的 app(看它 .app 里有没有 Electron Framework);按进程号记住,不每次扫目录。
    static func isElectron(pid: pid_t) -> Bool {
        electronLock.lock()
        defer { electronLock.unlock() }
        if let known = electronByPid[pid] { return known }
        let frameworks = NSRunningApplication(processIdentifier: pid)?.bundleURL?.appendingPathComponent("Contents/Frameworks").path
        let names = frameworks.flatMap { try? FileManager.default.contentsOfDirectory(atPath: $0) } ?? []
        let answer = looksLikeElectron(frameworkNames: names)
        electronByPid[pid] = answer
        return answer
    }

    static func windowList(_ params: [String: Any]) throws -> [String: Any] {
        guard let name = params.string("app") else { throw ComputerError.badRequest("windows 要 app") }
        let app = try runningApp(name)
        return ["windows": usableWindows(windows(pid: app.pid ?? 0)).map { $0.asJSON }]
    }
}
