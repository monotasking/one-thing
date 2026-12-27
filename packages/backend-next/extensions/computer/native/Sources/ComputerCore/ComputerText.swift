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

    public init(name: String, bundleId: String?, pid: Int32?, otherNames: [String] = []) {
        self.name = name
        self.bundleId = bundleId
        self.pid = pid
        self.otherNames = otherNames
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

func trimmed(_ text: String?) -> String? {
    guard let text else { return nil }
    let cleaned = text.trimmingCharacters(in: .whitespacesAndNewlines)
    return cleaned.isEmpty ? nil : cleaned
}
