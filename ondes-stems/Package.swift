// swift-tools-version: 5.9
import PackageDescription

// Ondes — séparation IA native (HTDemucs, ONNX Runtime avec Core ML)
let package = Package(
    name: "OndesStems",
    platforms: [.iOS(.v16)],
    products: [
        .library(name: "OndesStems", targets: ["OndesStemsPlugin"])
    ],
    dependencies: [
        .package(name: "capacitor-ios", path: "../ios/App/CapApp-SPM/symlinks/capacitor-ios"),
        .package(url: "https://github.com/microsoft/onnxruntime-swift-package-manager.git", from: "1.24.2")
    ],
    targets: [
        .target(
            name: "OndesStemsPlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-ios"),
                .product(name: "onnxruntime", package: "onnxruntime-swift-package-manager")
            ],
            path: "ios/Sources/OndesStemsPlugin")
    ]
)
