import AppKit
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
                rows.append(AppRow(name: display, bundleId: Bundle(path: path)?.bundleIdentifier, pid: nil, otherNames: [fileName]))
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
    static func runningApp(_ wanted: String) throws -> AppRow {
        guard let app = findApp(all(), wanted: wanted) else { throw ComputerError("app_not_found", "找不到 app「\(wanted)」") }
        guard app.pid != nil else { throw ComputerError("app_not_running", "\(app.name) 没在运行") }
        return app
    }

    /// 这个进程的全部窗口,前面的在上层。标题要有屏幕录制权限才读得到,没有时是空字符串。
    static func windows(pid: pid_t) -> [WindowRow] {
        guard let info = CGWindowListCopyWindowInfo([.optionAll, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return [] }
        return info.compactMap { row -> WindowRow? in
            guard (row[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value == pid,
                  let number = (row[kCGWindowNumber as String] as? NSNumber)?.uint32Value,
                  let boundsDict = row[kCGWindowBounds as String] as? NSDictionary,
                  let bounds = CGRect(dictionaryRepresentation: boundsDict as CFDictionary)
            else { return nil }
            return WindowRow(
                id: number,
                title: row[kCGWindowName as String] as? String ?? "",
                x: Double(bounds.origin.x),
                y: Double(bounds.origin.y),
                width: Double(bounds.size.width),
                height: Double(bounds.size.height),
                onScreen: (row[kCGWindowIsOnscreen as String] as? NSNumber)?.boolValue ?? false,
                layer: (row[kCGWindowLayer as String] as? NSNumber)?.intValue ?? 0
            )
        }
    }

    static func windowList(_ params: [String: Any]) throws -> [String: Any] {
        guard let name = params.string("app") else { throw ComputerError.badRequest("windows 要 app") }
        let app = try runningApp(name)
        return ["windows": usableWindows(windows(pid: app.pid ?? 0)).map { $0.asJSON }]
    }
}
