import ApplicationServices
import ComputerCore
import CoreGraphics
import Foundation
import ImageIO
import ScreenCaptureKit

/// look:挑一扇窗口,读它的无障碍树,按需要截这扇窗口(被别的窗口挡住也截得到)。都不抬窗口、不换前台。
enum Look {
    static let defaultLongEdge = 1568

    static func run(_ params: [String: Any], workspace: Workspace) async throws -> [String: Any] {
        guard let name = params.string("app") else { throw ComputerError.badRequest("look 要 app") }
        guard AXIsProcessTrusted() else { throw ComputerError("no_accessibility", "还没有辅助功能权限") }
        let app = try Apps.runningApp(name)
        let wanted = params.int("window").map { UInt32(clamping: $0) }
        let window = try await workspace.windowAllowingLaunch(of: app, wanted: wanted)
        return try await workspace.capture(app: app, window: window, screenshot: params.bool("screenshot", default: true), maxLongEdge: params.int("maxLongEdge") ?? defaultLongEdge)
    }

    /// 实时画面一帧的缺省长边:操控画面只有几百点宽,不用和交给模型的截图一样大。
    static let liveLongEdge = 960

    /// frame:只截一帧那扇窗口给操控画面的实时画面(第四期,后端每秒约问 5 次)。不读无障碍树、不存快照,
    /// 所以不要辅助功能权限,只要屏幕录制;窗口指定了编号就截它(后端记着这个会话最近看过哪扇),否则最上层那扇。
    static func frame(_ params: [String: Any], workspace: Workspace) async throws -> [String: Any] {
        guard let name = params.string("app") else { throw ComputerError.badRequest("frame 要 app") }
        guard CGPreflightScreenCaptureAccess() else { throw ComputerError("no_screen_recording", "还没有屏幕录制权限") }
        let app = try Apps.runningApp(name)
        let wanted = params.int("window").map { UInt32(clamping: $0) }
        let window = try workspace.window(of: app, wanted: wanted)
        let shot = try await Capture.window(window, maxLongEdge: params.int("maxLongEdge") ?? liveLongEdge)
        return ["window": window.asJSON, "screenshot": shot]
    }
}

/// 按窗口截图:ScreenCaptureKit 的单窗口过滤器,只截这扇窗口本身,不带别的 app,也不带鼠标。
enum Capture {
    static func window(_ row: WindowRow, maxLongEdge: Int) async throws -> [String: Any] {
        let content: SCShareableContent
        do {
            content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
        } catch {
            throw ComputerError("no_screen_recording", "列不出可截的窗口:\(error.localizedDescription)")
        }
        guard let target = content.windows.first(where: { $0.windowID == row.id }) else {
            throw ComputerError("no_window", "截图时找不到这扇窗口(可能最小化了)")
        }
        let filter = SCContentFilter(desktopIndependentWindow: target)
        let scale = Double(filter.pointPixelScale)
        let full = (width: Int((row.width * scale).rounded()), height: Int((row.height * scale).rounded()))
        let size = fitLongEdge(width: full.width, height: full.height, maxLongEdge: maxLongEdge)
        let config = SCStreamConfiguration()
        config.width = size.width
        config.height = size.height
        config.showsCursor = false
        config.ignoreShadowsSingleWindow = true
        let image: CGImage
        do {
            image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
        } catch {
            throw ComputerError("capture_failed", "截图失败:\(error.localizedDescription)")
        }
        guard let jpeg = encodeJPEG(image) else { throw ComputerError("capture_failed", "截图编码失败") }
        let geometry = screenshotGeometry(windowX: row.x, windowY: row.y, windowWidth: row.width, imageWidth: image.width)
        return [
            "data": jpeg.base64EncodedString(),
            "mime": "image/jpeg",
            "width": image.width,
            "height": image.height,
            "pointsPerPixel": geometry.pointsPerPixel,
            "origin": ["x": geometry.originX, "y": geometry.originY],
        ]
    }

    static func encodeJPEG(_ image: CGImage) -> Data? {
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data as CFMutableData, "public.jpeg" as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality as String: 0.8] as CFDictionary)
        return CGImageDestinationFinalize(destination) ? data as Data : nil
    }
}
