import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

/// 两项系统权限。macOS 把权限记在「负责的那只 app」名下:onething.app 拉起后端、后端拉起这只小程序,负责的就是 onething;
/// 开发时是启动 `bun run dev` 的那个终端。grantee 是那只 app 的名字,设置页照它告诉用户去系统设置里勾哪一项。
enum Permissions {
    static func state() -> [String: Any] {
        [
            "accessibility": AXIsProcessTrusted(),
            "screenRecording": CGPreflightScreenCaptureAccess(),
            "grantee": nullable(granteeName()),
        ]
    }

    /// 只在用户在设置页按「请求授权」时调:让系统把负责的那只 app 加进两张列表,并弹出系统自己的授权框。
    static func request() -> [String: Any] {
        let options = ["AXTrustedCheckOptionPrompt": true] as CFDictionary
        _ = AXIsProcessTrustedWithOptions(options)
        if !CGPreflightScreenCaptureAccess() { _ = CGRequestScreenCaptureAccess() }
        return state()
    }

    private typealias ResponsibleFn = @convention(c) (pid_t) -> pid_t

    /// libquarantine 的 responsibility_get_pid_responsible_for_pid:系统用它判权限记在谁名下。找不到就答 nil。
    private static func responsiblePid() -> pid_t? {
        guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_get_pid_responsible_for_pid") else { return nil }
        let responsible = unsafeBitCast(symbol, to: ResponsibleFn.self)(getpid())
        return responsible > 0 ? responsible : nil
    }

    static func granteeName() -> String? {
        guard let pid = responsiblePid(), let app = NSRunningApplication(processIdentifier: pid) else { return nil }
        if let name = app.localizedName, !name.isEmpty { return name }
        return app.bundleURL?.deletingPathExtension().lastPathComponent
    }
}

/// SkyLight 是系统的私有框架,后台投递点击与按键要用到它的两个函数;找不到就退回公开接口。这一版只报在不在。
enum SkyLight {
    static func availability() -> [String: Any] {
        let handle = dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_LAZY)
        func has(_ name: String) -> Bool {
            guard let handle else { return false }
            return dlsym(handle, name) != nil
        }
        return ["postToPid": has("SLEventPostToPid"), "postEventRecord": has("SLPSPostEventRecordTo")]
    }
}
