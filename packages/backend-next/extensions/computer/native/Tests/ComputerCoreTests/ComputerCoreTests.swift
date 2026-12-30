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

    func testParsesKeyCombos() {
        XCTAssertEqual(parseKeyCombo("cmd+s"), KeyCombo(keyCode: 0x01, command: true))
        XCTAssertEqual(parseKeyCombo("Shift+Tab"), KeyCombo(keyCode: KeyCodes.tab, shift: true))
        XCTAssertEqual(parseKeyCombo("ctrl+option+cmd+escape"), KeyCombo(keyCode: 0x35, command: true, option: true, control: true))
        XCTAssertEqual(parseKeyCombo("⌘K"), KeyCombo(keyCode: 0x28, command: true))
        XCTAssertEqual(parseKeyCombo("return")?.isSubmit, true)
        XCTAssertEqual(parseKeyCombo("cmd++"), KeyCombo(keyCode: 0x18, command: true, shift: true))
        XCTAssertEqual(parseKeyCombo("f5")?.keyCode, 0x60)
        XCTAssertNil(parseKeyCombo("hyper+x"))
        XCTAssertNil(parseKeyCombo("cmd+"))
        XCTAssertNil(parseKeyCombo("ctrl+不认识"))
        XCTAssertNil(parseKeyCombo(""))
    }

    func testSplitsTypingIntoPieces() {
        XCTAssertEqual(typingPieces("ab\ncd"), [.text("ab"), .newline, .text("cd")])
        let long = String(repeating: "字", count: typingChunkLength + 3)
        let pieces = typingPieces(long)
        XCTAssertEqual(pieces.count, 2)
        // 表情是两个 UTF-16 单元,不能被切成两半。
        let emoji = String(repeating: "a", count: typingChunkLength - 1) + "😀"
        XCTAssertEqual(typingPieces(emoji), [.text(String(repeating: "a", count: typingChunkLength - 1)), .text("😀")])
        XCTAssertEqual(typingPieces("\r\n"), [.newline])
    }

    func testTypesOneKeyPerCharacterForKeypads() {
        // 计算器这类只认每次按键的第一个字:一个字一段,换行照样单独按回车。
        XCTAssertEqual(typingPieces("12+3", chunkLength: 1), [.text("1"), .text("2"), .text("+"), .text("3")])
        XCTAssertEqual(typingPieces("a\n😀", chunkLength: 1), [.text("a"), .newline, .text("😀")])
        XCTAssertTrue(acceptsTextChunks(focusedRole: "AXTextArea"))
        XCTAssertTrue(acceptsTextChunks(focusedRole: "AXTextField"))
        XCTAssertFalse(acceptsTextChunks(focusedRole: "AXGroup"))
        XCTAssertFalse(acceptsTextChunks(focusedRole: nil))
    }

    func testMapsCharactersToKeys() {
        XCTAssertEqual(characterKeystroke("7"), KeyCombo(keyCode: 0x1A))
        XCTAssertEqual(characterKeystroke("+"), KeyCombo(keyCode: 0x18, shift: true))
        XCTAssertEqual(characterKeystroke("*"), KeyCombo(keyCode: 0x1C, shift: true))
        XCTAssertEqual(characterKeystroke("A"), KeyCombo(keyCode: 0x00, shift: true))
        XCTAssertEqual(characterKeystroke("="), KeyCombo(keyCode: 0x18))
        XCTAssertEqual(characterKeystroke(" "), KeyCombo(keyCode: KeyCodes.space))
        XCTAssertNil(characterKeystroke("中"))
        XCTAssertNil(characterKeystroke("😀"))
    }

    func testFindsProcessInsideBundle() {
        XCTAssertTrue(isInsideBundle(executable: "/System/Applications/Calculator.app/Contents/MacOS/Calculator", bundlePath: "/System/Applications/Calculator.app"))
        XCTAssertTrue(isInsideBundle(executable: "/Applications/A.app/Contents/MacOS/A", bundlePath: "/Applications/A.app/"))
        XCTAssertFalse(isInsideBundle(executable: "/Applications/A.app2/Contents/MacOS/A", bundlePath: "/Applications/A.app"))
        XCTAssertFalse(isInsideBundle(executable: "/usr/bin/true", bundlePath: "/"))
        let installed = AppRow(name: "计算器", bundleId: "com.apple.calculator", pid: nil, otherNames: ["Calculator"], path: "/System/Applications/Calculator.app")
        let running = installed.withPid(42)
        XCTAssertEqual(running.pid, 42)
        XCTAssertEqual(running.path, installed.path)
        XCTAssertEqual(running.otherNames, ["Calculator"])
    }

    func testExplainsUnchangedDrag() {
        let drag = ActAction.drag(from: .point(x: 1, y: 2), to: .point(x: 3, y: 4))
        XCTAssertEqual(explainVerdict(ActVerdict(.unchanged, "界面看起来没变"), for: drag), ActVerdict(.unchanged, dragUnchangedNote))
        XCTAssertEqual(explainVerdict(ActVerdict(.changed), for: drag), ActVerdict(.changed))
        let click = ActAction.click(target: .element(1), button: .left, count: 1)
        XCTAssertEqual(explainVerdict(ActVerdict(.unchanged, "x"), for: click), ActVerdict(.unchanged, "x"))
        let save = ActAction.key(combo: try! XCTUnwrap(parseKeyCombo("cmd+s")), text: "cmd+s")
        XCTAssertEqual(explainVerdict(ActVerdict(.unchanged, "x"), for: save), ActVerdict(.unchanged, commandKeyUnchangedNote))
        let close = ActAction.key(combo: try! XCTUnwrap(parseKeyCombo("cmd+w")), text: "cmd+w")
        XCTAssertEqual(explainVerdict(ActVerdict(.unchanged, "x"), for: close, method: "ax"), ActVerdict(.unchanged, closeRefusedNote))
        XCTAssertEqual(explainVerdict(ActVerdict(.unchanged, "x"), for: close, method: "events"), ActVerdict(.unchanged, commandKeyUnchangedNote))
        let enter = ActAction.key(combo: try! XCTUnwrap(parseKeyCombo("return")), text: "return")
        XCTAssertEqual(explainVerdict(ActVerdict(.unchanged, "x"), for: enter), ActVerdict(.unchanged, "x"))
    }

    func testRecognizesCloseWindowShortcut() {
        XCTAssertEqual(parseKeyCombo("cmd+w")?.isCloseWindow, true)
        XCTAssertEqual(parseKeyCombo("⌘W")?.isCloseWindow, true)
        XCTAssertEqual(parseKeyCombo("cmd+shift+w")?.isCloseWindow, false)
        XCTAssertEqual(parseKeyCombo("cmd+alt+w")?.isCloseWindow, false)
        XCTAssertEqual(parseKeyCombo("w")?.isCloseWindow, false)
    }

    func testParsesActions() throws {
        XCTAssertEqual(try parseAction(["kind": "click", "target": ["element": 3], "button": "right", "count": 1]).get(), .click(target: .element(3), button: .right, count: 1))
        XCTAssertEqual(try parseAction(["kind": "click", "target": ["x": 10.5, "y": 20]]).get(), .click(target: .point(x: 10.5, y: 20), button: .left, count: 1))
        XCTAssertEqual(try parseAction(["kind": "scroll", "target": ["element": 2], "direction": "down", "amount": 999]).get(), .scroll(target: .element(2), direction: .down, amount: scrollAmountLimit))
        XCTAssertEqual(try parseAction(["kind": "select_text", "element": 4, "start": 0, "end": 3]).get(), .selectText(element: 4, start: 0, end: 3))
        XCTAssertEqual(try parseAction(["kind": "drag", "from": ["element": 1], "to": ["x": 5, "y": 6]]).get().elementIndexes, [1])
        XCTAssertTrue(try parseAction(["kind": "type", "text": "hi"]).get().usesKeyboard)
        guard case .failure(let missing) = parseAction(["kind": "click"]) else { return XCTFail("缺 target 应当失败") }
        XCTAssertEqual(missing.code, "bad_request")
        guard case .failure(let badKey) = parseAction(["kind": "key", "keys": "cmd+不认识"]) else { return XCTFail("认不出的键应当失败") }
        XCTAssertEqual(badKey.code, "unknown_key")
        guard case .failure(let zero) = parseAction(["kind": "set_value", "element": 0, "value": "x"]) else { return XCTFail("序号 0 应当失败") }
        XCTAssertEqual(zero.code, "bad_request")
        guard case .failure(let unknown) = parseAction(["kind": "teleport"]) else { return XCTFail("不认识的动作应当失败") }
        XCTAssertEqual(unknown.code, "not_supported")
        guard case .failure(let none) = parseAction(nil) else { return XCTFail("缺 action 应当失败") }
        XCTAssertEqual(none.code, "bad_request")
    }

    func testNormalizesAxActionNames() {
        XCTAssertEqual(axActionName("AXShowMenu"), "AXShowMenu")
        XCTAssertEqual(axActionName("showmenu"), "AXShowMenu")
        XCTAssertEqual(axActionName("show_menu"), "AXShowMenu")
        XCTAssertEqual(axActionName("increment"), "AXIncrement")
        XCTAssertEqual(axActionName("scrollToVisible"), "AXScrollToVisible")
    }

    func testScrollAndDragGeometry() {
        XCTAssertEqual(scrollDeltas(.down, amount: 3).vertical, -3)
        XCTAssertEqual(scrollDeltas(.left, amount: 2).horizontal, 2)
        // 开着自然滚动时整个反号,「往下」仍然露出下面的内容。
        XCTAssertEqual(scrollDeltas(.down, amount: 3, naturalScrolling: true).vertical, 3)
        XCTAssertEqual(scrollDeltas(.up, amount: 3, naturalScrolling: true).vertical, -3)
        XCTAssertEqual(scrollDeltas(.right, amount: 1, naturalScrolling: true).horizontal, 1)
        let path = dragPath(fromX: 0, fromY: 0, toX: 80, toY: 40, steps: 4)
        XCTAssertEqual(path.count, 4)
        XCTAssertEqual(path.last?.x, 80)
        XCTAssertEqual(path.first?.y, 10)
        XCTAssertEqual(centerOf(x: 10, y: 20, width: 100, height: 40).x, 60)
    }

    func testFingerprintAndVerdicts() {
        let rows: [[String: Any]] = [["role": "AXButton", "label": "发送", "depth": 1, "frame": ["x": 1.2, "y": 2.0, "width": 30.0, "height": 20.0]]]
        let before = treeFingerprint(windowIds: [7], elements: rows)
        XCTAssertEqual(before, treeFingerprint(windowIds: [7], elements: rows))
        XCTAssertNotEqual(before, treeFingerprint(windowIds: [7, 8], elements: rows))
        let moved: [[String: Any]] = [["role": "AXButton", "label": "发送", "depth": 1, "frame": ["x": 1.2, "y": 40.0, "width": 30.0, "height": 20.0]]]
        XCTAssertNotEqual(before, treeFingerprint(windowIds: [7], elements: moved))
        XCTAssertEqual(verdictByTree(before: "a", after: "b", beforeCount: 1, afterCount: 1).effect, .changed)
        XCTAssertEqual(verdictByTree(before: "a", after: "a", beforeCount: 2, afterCount: 2).effect, .unverifiable)
        XCTAssertEqual(verdictByTree(before: "a", after: "a", beforeCount: 20, afterCount: 20).effect, .unchanged)
        XCTAssertEqual(verdictByValue(wanted: "x", readBack: "x").effect, .changed)
        XCTAssertEqual(verdictByValue(wanted: "x", readBack: "y").effect, .unchanged)
        XCTAssertEqual(verdictByValue(wanted: "x", readBack: nil).effect, .unverifiable)
        XCTAssertEqual(verdictByTyping(typed: "abc", before: "", after: "abc").effect, .changed)
        XCTAssertEqual(verdictByTyping(typed: "abc", before: "x", after: "x").effect, .unchanged)
        XCTAssertNotNil(verdictByTyping(typed: "abc", before: "", after: "ABC").note)
        XCTAssertEqual(verdictByTyping(typed: "abc", before: nil, after: "abc").effect, .unverifiable)
        XCTAssertEqual(ActVerdict(.unchanged, "n").asJSON["kind"] as? String, "unchanged")
    }

    func testSnapshotStoreKeepsTheNewest() {
        let store = SnapshotStore<[Int]>(capacity: 2)
        let first = store.add(pid: 1, windowId: 9, fingerprint: "a", elementCount: 1, payload: [1])
        let second = store.add(pid: 1, windowId: 9, fingerprint: "b", elementCount: 1, payload: [2])
        let third = store.add(pid: 2, windowId: 3, fingerprint: "c", elementCount: 1, payload: [3])
        XCTAssertNil(store.get(first.id))
        XCTAssertEqual(store.get(second.id)?.payload, [2])
        XCTAssertEqual(store.get(third.id)?.pid, 2)
        XCTAssertEqual(store.count, 2)
        XCTAssertTrue(second.id < third.id)
    }

    func testZoomRegionIsClampedIntoTheWindow() {
        let window = WindowRow(id: 1, title: "", x: 100, y: 50, width: 400, height: 300, onScreen: true, layer: 0)
        let inside = zoomRegion(window: window, x: 150, y: 80, width: 100, height: 60)
        XCTAssertEqual(inside?.x, 50)
        XCTAssertEqual(inside?.y, 30)
        XCTAssertEqual(inside?.width, 100)
        let clipped = zoomRegion(window: window, x: 450, y: 300, width: 200, height: 200)
        XCTAssertEqual(clipped?.width, 50)
        XCTAssertEqual(clipped?.height, 50)
        XCTAssertNil(zoomRegion(window: window, x: 0, y: 0, width: 50, height: 50))
        XCTAssertNil(zoomRegion(window: window, x: 495, y: 60, width: 100, height: 100))
        XCTAssertNil(zoomRegion(window: window, x: 150, y: 80, width: 0, height: 60))
    }

    func testForegroundGuards() {
        XCTAssertTrue(userIsActive(secondsSinceInput: 0.2))
        XCTAssertFalse(userIsActive(secondsSinceInput: 3))
        XCTAssertFalse(userIsActive(secondsSinceInput: .infinity))
        XCTAssertFalse(cursorTakenOver(expectedX: 10, expectedY: 10, actualX: 11, actualY: 12))
        XCTAssertTrue(cursorTakenOver(expectedX: 10, expectedY: 10, actualX: 40, actualY: 10))
        XCTAssertTrue(keyboardTakenOver(secondsSinceKey: 0.1, secondsSinceStart: 0.5))
        XCTAssertFalse(keyboardTakenOver(secondsSinceKey: 2, secondsSinceStart: 0.5))
        XCTAssertTrue(usesForeground(.click(target: .element(1), button: .left, count: 1)))
        XCTAssertTrue(usesForeground(.type(text: "a")))
        XCTAssertFalse(usesForeground(.setValue(element: 1, value: "a")))
    }

    func testElectronVerdictAndCovering() {
        XCTAssertTrue(looksLikeElectron(frameworkNames: ["Squirrel.framework", "Electron Framework.framework"]))
        XCTAssertFalse(looksLikeElectron(frameworkNames: ["Sparkle.framework"]))
        XCTAssertEqual(electronVerdict(ActVerdict(.unchanged, "x"), occluded: true).effect, .unverifiable)
        XCTAssertEqual(electronVerdict(ActVerdict(.unchanged, "x"), occluded: false).effect, .unchanged)
        XCTAssertEqual(electronVerdict(ActVerdict(.changed), occluded: true).effect, .changed)
        let target = WindowRow(id: 2, title: "", x: 100, y: 100, width: 200, height: 100, onScreen: true, layer: 0)
        let big = WindowRow(id: 3, title: "", x: 0, y: 0, width: 800, height: 600, onScreen: true, layer: 0)
        let small = WindowRow(id: 4, title: "", x: 90, y: 90, width: 50, height: 50, onScreen: true, layer: 0)
        XCTAssertTrue(windowIsCovered(target, above: [big]))
        XCTAssertFalse(windowIsCovered(target, above: [small]))
        XCTAssertFalse(windowIsCovered(target, above: []))
    }

    func testOffscreenFramesAndCovers() {
        let window = WindowRow(id: 2, title: "", x: 100, y: 100, width: 400, height: 300, onScreen: true, layer: 0)
        // 滚出可见区的行在窗口下面、上面;贴边、跨边的照旧读;不报大小的容器不跳。
        XCTAssertTrue(frameIsOutside(x: 100, y: 450, width: 200, height: 40, window: window))
        XCTAssertTrue(frameIsOutside(x: 100, y: 20, width: 200, height: 40, window: window))
        XCTAssertFalse(frameIsOutside(x: 100, y: 380, width: 200, height: 40, window: window))
        XCTAssertFalse(frameIsOutside(x: 120, y: 120, width: 50, height: 20, window: window))
        XCTAssertFalse(frameIsOutside(x: 900, y: 900, width: 0, height: 0, window: window))
        let half = WindowRow(id: 3, title: "", x: 300, y: 0, width: 800, height: 900, onScreen: true, layer: 0)
        let floating = WindowRow(id: 4, title: "", x: 0, y: 0, width: 2000, height: 2000, onScreen: true, layer: 25)
        let hidden = WindowRow(id: 5, title: "", x: 0, y: 0, width: 2000, height: 2000, onScreen: false, layer: 0)
        let away = WindowRow(id: 6, title: "", x: 900, y: 900, width: 100, height: 100, onScreen: true, layer: 0)
        XCTAssertEqual(coversOn(window, above: [half, floating, hidden, away, window]), [ScreenBox(x: 300, y: 100, width: 200, height: 300)])
        XCTAssertEqual(coversOn(window, above: []), [])
    }

    func testSelectedRowsChangeTheFingerprint() {
        let row: [String: Any] = ["role": "AXRow", "label": "", "depth": 3]
        var selected = row
        selected["selected"] = true
        XCTAssertNotEqual(treeFingerprint(windowIds: [1], elements: [row]), treeFingerprint(windowIds: [1], elements: [selected]))
    }
}

