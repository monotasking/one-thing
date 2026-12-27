import Foundation

/// 元素表里的值太长(整篇文章)时只留开头。
public let valuePreviewLength = 120

/// 一个元素的文字:标题、描述、帮助、标识里第一句有字的,再带上值(密码框不带值)。
public func elementLabel(title: String?, description: String?, help: String?, identifier: String?, value: String?, secure: Bool) -> String {
    let name = [title, description, help].compactMap { trimmed($0) }.first ?? trimmed(identifier) ?? ""
    guard !secure, let shown = trimmed(value), shown != name else { return name }
    let clipped = shown.count > valuePreviewLength ? String(shown.prefix(valuePreviewLength)) + "…" : shown
    return name.isEmpty ? clipped : "\(name) = \(clipped)"
}

/// 这个元素是不是密码框:AX 的子角色 AXSecureTextField,或角色本身就是它。
public func isSecureField(role: String?, subrole: String?) -> Bool {
    role == "AXSecureTextField" || subrole == "AXSecureTextField"
}

public struct AppRow {
    public let name: String
    public let bundleId: String?
    public let pid: Int32?
    /// 显示名之外也认的名字:.app 的文件名(「备忘录」的文件名是 Notes)。
    public let otherNames: [String]
    /// 装在磁盘上的那一份 .app 的路径;运行中的行不一定有。用来在系统的运行中列表还没跟上时按进程路径认出它。
    public let path: String?

    public init(name: String, bundleId: String?, pid: Int32?, otherNames: [String] = [], path: String? = nil) {
        self.name = name
        self.bundleId = bundleId
        self.pid = pid
        self.otherNames = otherNames
        self.path = path
    }

    /// 同一个 app,换上刚查到的进程号。
    public func withPid(_ pid: Int32, name: String? = nil) -> AppRow {
        AppRow(name: name ?? self.name, bundleId: bundleId, pid: pid, otherNames: otherNames, path: path)
    }

    public var running: Bool { pid != nil }
}

/// 按显示名或 bundle id 找 app,大小写不敏感;同名的里面先挑正在运行的。
public func findApp(_ apps: [AppRow], wanted: String) -> AppRow? {
    let key = wanted.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    guard !key.isEmpty else { return nil }
    let matches = apps.filter { app in
        app.name.lowercased() == key || app.bundleId?.lowercased() == key || app.otherNames.contains { $0.lowercased() == key }
    }
    return matches.first { $0.running } ?? matches.first
}

/// 同一个 app 既在运行又装在磁盘上时只留运行中的那一行;按名字排序,运行中的在前。
public func mergeApps(running: [AppRow], installed: [AppRow]) -> [AppRow] {
    var seen = Set<String>()
    var rows: [AppRow] = []
    for app in running + installed {
        let key = (app.bundleId ?? app.name).lowercased()
        if seen.insert(key).inserted { rows.append(app) }
    }
    return rows.sorted { lhs, rhs in
        if lhs.running != rhs.running { return lhs.running }
        return lhs.name.localizedCaseInsensitiveCompare(rhs.name) == .orderedAscending
    }
}

/// 这个可执行文件是不是这只 .app 里面的(`/Applications/Calculator.app/Contents/MacOS/Calculator` 属于 `/Applications/Calculator.app`)。
/// 路径末尾的斜杠不算;只认 Contents 下面的,免得 `/Applications/Calc.app` 认成 `/Applications/Calc.app2` 里的程序。
public func isInsideBundle(executable: String, bundlePath: String) -> Bool {
    var bundle = bundlePath
    while bundle.count > 1 && bundle.hasSuffix("/") { bundle.removeLast() }
    guard !bundle.isEmpty, bundle != "/" else { return false }
    return executable.hasPrefix(bundle + "/Contents/")
}

func trimmed(_ text: String?) -> String? {
    guard let text else { return nil }
    let cleaned = text.trimmingCharacters(in: .whitespacesAndNewlines)
    return cleaned.isEmpty ? nil : cleaned
}
