import ComputerCore
import XCTest

final class ComputerCoreTests: XCTestCase {
    func testParsesRequest() throws {
        guard case .success(let request) = parseRequest(#"{"id":7,"method":"look","params":{"app":"Notes","screenshot":false}}"#) else { return XCTFail("应当解析成功") }
        XCTAssertEqual(request.id, 7)
        XCTAssertEqual(request.method, "look")
        XCTAssertEqual(request.params.string("app"), "Notes")
        XCTAssertFalse(request.params.bool("screenshot", default: true))
        XCTAssertNil(request.params.int("window"))
    }

    func testBadRequestKeepsIdWhenKnown() {
        guard case .failure(let failure) = parseRequest(#"{"id":3}"#) else { return XCTFail("缺 method 应当失败") }
        XCTAssertEqual(failure.id, 3)
        XCTAssertEqual(failure.error.code, "bad_request")
        guard case .failure(let garbage) = parseRequest("not json") else { return XCTFail("不是 JSON 应当失败") }
        XCTAssertNil(garbage.id)
    }

    func testEncodesOneLine() throws {
        let line = encodeResult(id: 1, result: ["ok": true, "path": "a/b"])
        XCTAssertFalse(line.contains("\n"))
        let object = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any])
        XCTAssertEqual((object["id"] as? NSNumber)?.intValue, 1)
        XCTAssertTrue(line.contains("a/b"))
        let failure = encodeError(id: nil, error: ComputerError("no_window", "没有窗口"))
        XCTAssertTrue(failure.contains("\"id\":null"))
        XCTAssertTrue(failure.contains("no_window"))
    }

    func testFitsLongEdge() {
        XCTAssertEqual(fitLongEdge(width: 3136, height: 1960, maxLongEdge: 1568).width, 1568)
        XCTAssertEqual(fitLongEdge(width: 3136, height: 1960, maxLongEdge: 1568).height, 980)
        XCTAssertEqual(fitLongEdge(width: 800, height: 600, maxLongEdge: 1568).width, 800)
        XCTAssertEqual(fitLongEdge(width: 10, height: 5000, maxLongEdge: 100).width, 1)
    }

    func testPicksFrontmostUsableWindow() {
        let rows = [
            WindowRow(id: 1, title: "toolbar", x: 0, y: 0, width: 20, height: 20, onScreen: true, layer: 0),
            WindowRow(id: 2, title: "menu", x: 0, y: 0, width: 400, height: 300, onScreen: true, layer: 25),
            WindowRow(id: 3, title: "hidden", x: 0, y: 0, width: 400, height: 300, onScreen: false, layer: 0),
            WindowRow(id: 4, title: "main", x: 0, y: 0, width: 800, height: 600, onScreen: true, layer: 0),
        ]
        XCTAssertEqual(pickWindow(rows, wanted: nil)?.id, 4)
        XCTAssertEqual(pickWindow(rows, wanted: 3)?.id, 3)
        XCTAssertNil(pickWindow(rows, wanted: 2))
        XCTAssertEqual(pickWindow([rows[2]], wanted: nil)?.id, 3)
    }

    func testScreenshotGeometry() {
        let geometry = screenshotGeometry(windowX: 100, windowY: 50, windowWidth: 1600, imageWidth: 800)
        XCTAssertEqual(geometry.pointsPerPixel, 2)
        XCTAssertEqual(geometry.originX, 100)
        XCTAssertEqual(geometry.originY, 50)
    }

    func testElementLabel() {
        XCTAssertEqual(elementLabel(title: "发送", description: nil, help: nil, identifier: nil, value: nil, secure: false), "发送")
        XCTAssertEqual(elementLabel(title: nil, description: "搜索", help: nil, identifier: nil, value: "天气", secure: false), "搜索 = 天气")
        XCTAssertEqual(elementLabel(title: "密码", description: nil, help: nil, identifier: nil, value: "hunter2", secure: true), "密码")
        XCTAssertEqual(elementLabel(title: " ", description: nil, help: nil, identifier: "save-button", value: nil, secure: false), "save-button")
        let long = String(repeating: "字", count: 200)
        XCTAssertEqual(elementLabel(title: nil, description: nil, help: nil, identifier: nil, value: long, secure: false).count, valuePreviewLength + 1)
    }

    func testSecureField() {
        XCTAssertTrue(isSecureField(role: "AXTextField", subrole: "AXSecureTextField"))
        XCTAssertFalse(isSecureField(role: "AXTextField", subrole: nil))
    }

    func testFindsAppsByAnyName() {
        let apps = mergeApps(
            running: [AppRow(name: "备忘录", bundleId: "com.apple.Notes", pid: 42, otherNames: ["Notes"])],
            installed: [AppRow(name: "备忘录", bundleId: "com.apple.Notes", pid: nil, otherNames: ["Notes"]), AppRow(name: "计算器", bundleId: "com.apple.calculator", pid: nil)]
        )
        XCTAssertEqual(apps.count, 2)
        XCTAssertEqual(apps.first?.name, "备忘录")
        XCTAssertEqual(findApp(apps, wanted: "notes")?.pid, 42)
        XCTAssertEqual(findApp(apps, wanted: "COM.APPLE.NOTES")?.pid, 42)
        XCTAssertNil(findApp(apps, wanted: "计算器")?.pid)
        XCTAssertNil(findApp(apps, wanted: "  "))
    }
}
