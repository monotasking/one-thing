// swift-tools-version:5.9
// onething 自带的 macOS 电脑操控驱动:一只 stdio 小程序,后端按行发 JSON 请求、按行收 JSON 回答。
// ComputerCore 是不碰系统接口的纯逻辑(协议、几何、文字),能在 CI 上跑单测;onething-computer 是调 AX、ScreenCaptureKit 的那一层。
import PackageDescription

let package = Package(
    name: "onething-computer",
    platforms: [.macOS(.v14)],
    targets: [
        .target(name: "ComputerCore", path: "Sources/ComputerCore"),
        .executableTarget(
            name: "onething-computer",
            dependencies: ["ComputerCore"],
            path: "Sources/onething-computer",
            linkerSettings: [
                .linkedFramework("AppKit"),
                .linkedFramework("ApplicationServices"),
                .linkedFramework("ScreenCaptureKit"),
                .linkedFramework("ImageIO"),
            ]
        ),
        .testTarget(name: "ComputerCoreTests", dependencies: ["ComputerCore"], path: "Tests/ComputerCoreTests"),
    ]
)
