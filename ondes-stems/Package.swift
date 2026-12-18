// swift-tools-version: 5.9
import PackageDescription

// Ondes — séparation IA native (HTDemucs) pour iPhone.
// OndesDemucs : le calcul en C (API C d'ONNX Runtime) ; OndesStemsPlugin : le module Capacitor en Swift.
let package = Package(
    name: "OndesStems",
    platforms: [.iOS(.v16)],
    products: [
        .library(name: "OndesStems", targets: ["OndesStemsPlugin"])
    ],
    dependencies: [
        .package(name: "capacitor-ios", path: "../ios/App/CapApp-SPM/symlinks/capacitor-ios")
    ],
    targets: [
        // ONNX Runtime 1.24.2 (Microsoft, MIT), archive d'origine vérifiée par empreinte SHA-256 (voir ios/vendor/LISEZMOI.txt)
        .binaryTarget(name: "onnxruntime", path: "ios/vendor/pod-archive-onnxruntime-c-1.24.2.zip"),
        .target(
            name: "OndesDemucs",
            dependencies: ["onnxruntime"],
            path: "ios/Sources/OndesDemucs",
            linkerSettings: [.linkedLibrary("c++"), .linkedFramework("CoreML"), .linkedFramework("Foundation")]),
        .target(
            name: "OndesStemsPlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-ios"),
                "OndesDemucs"
            ],
            path: "ios/Sources/OndesStemsPlugin")
    ]
)
