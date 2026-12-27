import AppKit
import ComputerCore
import Foundation

/// stdout 只有一个写者:回答可能并发算完,写的时候排队,一行不会被另一行插进来。
final class OutputWriter {
    private let queue = DispatchQueue(label: "onething-computer.output")

    func write(_ line: String) {
        queue.sync {
            FileHandle.standardOutput.write(Data((line + "\n").utf8))
        }
    }
}

/// 收一行请求,按 method 分发,算完写回一行。每个请求各自在一个 Task 里跑,一个慢的截图不挡别的请求。
final class RequestHandler {
    private let output: OutputWriter
    private let tree = AXTreeReader()

    init(output: OutputWriter) {
        self.output = output
    }

    func accept(_ line: String) {
        switch parseRequest(line) {
        case .failure(let failure):
            output.write(encodeError(id: failure.id, error: failure.error))
        case .success(let request):
            Task {
                do {
                    let result = try await self.handle(request)
                    self.output.write(encodeResult(id: request.id, result: result))
                } catch let error as ComputerError {
                    self.output.write(encodeError(id: request.id, error: error))
                } catch {
                    self.output.write(encodeError(id: request.id, error: ComputerError("internal", String(describing: error))))
                }
            }
        }
    }

    private func handle(_ request: ComputerRequest) async throws -> [String: Any] {
        switch request.method {
        case "hello": return hello()
        case "permissions": return Permissions.state()
        case "request_permissions": return Permissions.request()
        case "apps": return Apps.list()
        case "windows": return try Apps.windowList(request.params)
        case "look": return try await Look.run(request.params, tree: tree)
        case "probe": return probe()
        case "act": throw ComputerError("not_supported", "这一版只能看;点击、输入等动作在下一版")
        default: throw ComputerError("unknown_method", "不认识的方法:\(request.method)")
        }
    }

    /// 后端连上后先问这一句:协议版本、系统版本、两项权限、私有接口在不在。
    private func hello() -> [String: Any] {
        let os = ProcessInfo.processInfo.operatingSystemVersion
        var facts = Permissions.state()
        facts["protocol"] = computerProtocolVersion
        facts["macos"] = "\(os.majorVersion).\(os.minorVersion).\(os.patchVersion)"
        facts["skyLight"] = SkyLight.availability()
        facts["actions"] = false
        return facts
    }

    /// 真机门用:此刻的前台 app 与真鼠标位置,用来证明「看」和「动」都没碰它们。
    private func probe() -> [String: Any] {
        let cursor = CGEvent(source: nil)?.location ?? .zero
        return [
            "frontmost": nullable(NSWorkspace.shared.frontmostApplication?.bundleIdentifier),
            "cursor": ["x": Double(cursor.x), "y": Double(cursor.y)],
        ]
    }
}

/// JSON 里写 null 的那一格。
func nullable(_ value: Any?) -> Any {
    value ?? NSNull()
}
