// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "LogisticPDFEditor",
    platforms: [.iOS(.v17)],
    products: [
        .library(name: "LogisticPDFCore", targets: ["LogisticPDFCore"]),
    ],
    dependencies: [
        .package(url: "https://github.com/y-crdt/yswift.git", from: "0.2.1"),
    ],
    targets: [
        .target(
            name: "LogisticPDFCore",
            dependencies: [
                .product(name: "YSwift", package: "yswift"),
            ],
            path: "Sources/LogisticPDFCore"
        ),
        .testTarget(
            name: "LogisticPDFCoreTests",
            dependencies: ["LogisticPDFCore"],
            path: "Tests/LogisticPDFCoreTests"
        ),
    ]
)
