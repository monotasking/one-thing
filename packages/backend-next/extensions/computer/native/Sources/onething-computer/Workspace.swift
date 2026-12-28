import ApplicationServices
import ComputerCore
import CoreGraphics
import Foundation

/// look 与 act 共用的那一份状态:无障碍树的读法、最近几次的快照(序号 → 元素)。
/// 每次读完一扇窗口都存一份快照,回答里带上快照编号;动作按编号找元素,所以两个会话交替看同一个 app 也不会按错号。
final class Workspace {
    let tree = AXTreeReader()
    let snapshots = SnapshotStore<[AXUIElement]>(capacity: 16)

    /// 挑一扇窗口:指定了编号就用它,否则最上层在屏上的那一扇。
    func window(of app: AppRow, wanted: UInt32?) throws -> WindowRow {
        guard let window = pickWindow(Apps.windows(pid: app.pid ?? 0), wanted: wanted) else {
            throw ComputerError("no_window", wanted == nil ? "\(app.name) 现在没有能操作的窗口" : "\(app.name) 没有编号 \(wanted ?? 0) 的窗口")
        }
        return window
    }

    /// 刚启动的 app 等它开出第一扇窗口,最多等这么久。
    static let launchGraceSeconds = 3.0

    /// 和 window(of:wanted:) 一样,只是 app 刚启动、还没有窗口时等一会儿(每 200 毫秒再看一次)。
    func windowAllowingLaunch(of app: AppRow, wanted: UInt32?) async throws -> WindowRow {
        let deadline = Date().addingTimeInterval(Self.launchGraceSeconds)
        while true {
            do {
                return try window(of: app, wanted: wanted)
            } catch let error as ComputerError where error.code == "no_window" && wanted == nil && Date() < deadline && Apps.justLaunched(pid: app.pid ?? 0) {
                try await Task.sleep(nanoseconds: 200_000_000)
            }
        }
    }

    /// 读这扇窗口、存一份快照,按需要截图。回答的形状就是 look 的回答。
    func capture(app: AppRow, window: WindowRow, screenshot: Bool, maxLongEdge: Int) async throws -> [String: Any] {
        let pid = app.pid ?? 0
        let read = try tree.read(pid: pid, window: window)
        let mark = treeFingerprint(windowIds: usableWindows(Apps.windows(pid: pid)).map(\.id), elements: read.elements)
        let snapshot = snapshots.add(pid: pid, windowId: window.id, fingerprint: mark, elementCount: read.elements.count, payload: read.refs)
        var result: [String: Any] = [
            "app": ["name": app.name, "bundleId": nullable(app.bundleId), "pid": Int(pid)] as [String: Any],
            "window": window.asJSON,
            "elements": read.elements,
            "truncated": read.truncated,
            "offscreen": read.offscreen,
            "snapshot": snapshot.id,
        ]
        // Electron 的窗口被整个挡住时界面可能停在挡住之前;照实告诉后端,结果里说一句。
        if Apps.isElectron(pid: pid) {
            result["electron"] = true
            result["covered"] = Apps.covered(window)
        }
        if screenshot {
            if !CGPreflightScreenCaptureAccess() {
                result["screenshotError"] = ["code": "no_screen_recording", "message": "还没有屏幕录制权限"]
            } else {
                do {
                    result["screenshot"] = try await Capture.window(window, maxLongEdge: maxLongEdge)
                } catch let error as ComputerError {
                    result["screenshotError"] = ["code": error.code, "message": error.message]
                }
            }
        }
        return result
    }

    /// 只读一遍树算指纹(动作后等界面变时轮询用),不存快照、不截图。
    func fingerprint(pid: pid_t, window: WindowRow) -> (mark: String, count: Int)? {
        guard let read = try? tree.read(pid: pid, window: window) else { return nil }
        return (treeFingerprint(windowIds: usableWindows(Apps.windows(pid: pid)).map(\.id), elements: read.elements), read.elements.count)
    }
}
