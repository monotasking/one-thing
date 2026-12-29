import AppKit
import ApplicationServices
import ComputerCore
import Foundation

/// open:在后台打开一个 app(不激活、不抬到前面、不换你的前台 app),等它开出窗口,再像 look 一样交回界面。
/// 已经开着、也有窗口的就直接看;开着但没有窗口的(关掉了最后一扇),按 Dock 图标那样请它再开一扇,同样不激活。
enum Open {
    /// 等新开的 app 开出第一扇窗口,最多这么久。
    static let windowWaitSeconds = 6.0

    static func run(_ params: [String: Any], workspace: Workspace) async throws -> [String: Any] {
        guard let name = params.string("app") else { throw ComputerError.badRequest("open 要 app") }
        guard AXIsProcessTrusted() else { throw ComputerError("no_accessibility", "还没有辅助功能权限") }
        guard let known = findApp(Apps.all(), wanted: name) else { throw ComputerError("app_not_found", "找不到 app「\(name)」") }
        var app = known
        var launched = false
        if let pid = known.pid, pickWindow(Apps.windows(pid: pid), wanted: nil) != nil {
            // 开着、有窗口:不碰它。
        } else {
            guard let url = bundleURL(of: known) else { throw ComputerError("app_not_found", "找不到 \(known.name) 装在哪里") }
            let configuration = NSWorkspace.OpenConfiguration()
            configuration.activates = false
            configuration.addsToRecentItems = false
            let running: NSRunningApplication
            do {
                running = try await NSWorkspace.shared.openApplication(at: url, configuration: configuration)
            } catch {
                throw ComputerError("open_failed", "打不开 \(known.name):\(error.localizedDescription)")
            }
            app = known.withPid(running.processIdentifier, name: running.localizedName)
            launched = known.pid == nil
        }
        let window = try await waitForWindow(app)
        var result = try await workspace.capture(app: app, window: window, screenshot: params.bool("screenshot", default: true), maxLongEdge: params.int("maxLongEdge") ?? Look.defaultLongEdge)
        result["launched"] = launched
        return result
    }

    private static func bundleURL(of app: AppRow) -> URL? {
        if let pid = app.pid, let url = NSRunningApplication(processIdentifier: pid)?.bundleURL { return url }
        if let path = app.path { return URL(fileURLWithPath: path) }
        if let id = app.bundleId { return NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) }
        return nil
    }

    private static func waitForWindow(_ app: AppRow) async throws -> WindowRow {
        let deadline = Date().addingTimeInterval(windowWaitSeconds)
        while true {
            if let window = pickWindow(Apps.windows(pid: app.pid ?? 0), wanted: nil) { return window }
            if Date() >= deadline { throw ComputerError("no_window", "\(app.name) 打开了,但 \(Int(windowWaitSeconds)) 秒内没有开出窗口") }
            try await Task.sleep(nanoseconds: 200_000_000)
        }
    }
}
