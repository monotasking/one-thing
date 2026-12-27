import ApplicationServices
import ComputerCore
import CoreGraphics
import Foundation
import ImageIO
import ScreenCaptureKit

/// look:挑一扇窗口,读它的无障碍树,按需要截这扇窗口(被别的窗口挡住也截得到)。都不抬窗口、不换前台。
enum Look {
    static let defaultLongEdge = 1568

    static func run(_ params: [String: Any], tree: AXTreeReader) async throws -> [String: Any] {
        guard let name = params.string("app") else { throw ComputerError.badRequest("look 要 app") }
        guard AXIsProcessTrusted() else { throw ComputerError("no_accessibility", "还没有辅助功能权限") }
        let app = try Apps.runningApp(name)
        let pid = app.pid ?? 0
        let wanted = params.int("window").map { UInt32(clamping: $0) }
        guard let window = pickWindow(Apps.windows(pid: pid), wanted: wanted) else {
            throw ComputerError("no_window", wanted == nil ? "\(app.name) 现在没有能操作的窗口" : "\(app.name) 没有编号 \(wanted ?? 0) 的窗口")
        }
        let read = try tree.read(pid: pid, window: window)
        var result: [String: Any] = [
            "app": ["name": app.name, "bundleId": nullable(app.bundleId), "pid": Int(pid)] as [String: Any],
            "window": window.asJSON,
            "elements": read.elements,
            "truncated": read.truncated,
        ]
        if params.bool("screenshot", default: true) {
            if !CGPreflightScreenCaptureAccess() {
                result["screenshotError"] = ["code": "no_screen_recording", "message": "还没有屏幕录制权限"]
            } else {
                do {
                    result["screenshot"] = try await Capture.window(window, maxLongEdge: params.int("maxLongEdge") ?? defaultLongEdge)
                } catch let error as ComputerError {
                    result["screenshotError"] = ["code": error.code, "message": error.message]
                }
            }
        }
        return result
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
