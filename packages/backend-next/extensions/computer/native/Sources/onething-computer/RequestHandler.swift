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

/// 收一行请求,按 method 分发,算完写回一行。每个请求各自在一个 Task 里跑,一个慢的截图不挡别的请求;
/// 实时画面的 frame(每秒约 5 次)也不进动作的队,截图和动作互不等。
final class RequestHandler {
    private let output: OutputWriter
    private let workspace = Workspace()
    /// 动作一个接一个做:两步动作交错发事件,app 收到的就是一串乱序的键鼠。看(look)不排队。
    private let chainLock = NSLock()
    private var actTail: Task<Void, Never>? = nil

    init(output: OutputWriter) {
        self.output = output
    }

    func accept(_ line: String) {
        switch parseRequest(line) {
        case .failure(let failure):
            output.write(encodeError(id: failure.id, error: failure.error))
        case .success(let request):
            let work = { () async -> Void in
                do {
                    let result = try await self.handle(request)
                    self.output.write(encodeResult(id: request.id, result: result))
                } catch let error as ComputerError {
                    self.output.write(encodeError(id: request.id, error: error))
                } catch {
                    self.output.write(encodeError(id: request.id, error: ComputerError("internal", String(describing: error))))
                }
            }
            guard request.method == "act" else {
                Task { await work() }
                return
            }
            chainLock.lock()
            let previous = actTail
            actTail = Task {
                await previous?.value
                await work()
            }
            chainLock.unlock()
        }
    }

    private func handle(_ request: ComputerRequest) async throws -> [String: Any] {
        switch request.method {
        case "hello": return hello()
        case "permissions": return Permissions.state()
        case "request_permissions": return Permissions.request()
        case "apps": return Apps.list()
        case "windows": return try Apps.windowList(request.params)
        case "look": return try await Look.run(request.params, workspace: workspace)
        case "frame": return try await Look.frame(request.params, workspace: workspace)
        case "zoom": return try await Look.zoom(request.params, workspace: workspace)
        case "open": return try await Open.run(request.params, workspace: workspace)
        case "probe": return probe()
        case "act": return try await Act.run(request.params, workspace: workspace)
        default: throw ComputerError("unknown_method", "不认识的方法:\(request.method)")
        }
    }

    /// 后端连上后先问这一句:协议版本、系统版本、两项权限、私有接口在不在。
    private func hello() -> [String: Any] {
        let os = ProcessInfo.processInfo.operatingSystemVersion
        var facts = Permissions.state()
        facts["protocol"] = computerProtocolVersion
        facts["macos"] = "\(os.majorVersion).\(os.minorVersion).\(os.patchVersion)"
        facts["skyLight"] = Events.availability()
        facts["actions"] = true
        facts["foreground"] = true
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
