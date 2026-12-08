// swift-tools-version: 6.0
import PackageDescription

/// GuapoCore is the app's pure-Swift domain layer: models, wire formats,
/// freshness, filtering, flat-lay geometry, look building and the catalog
/// touch-up. It imports only Foundation, so everything in it is unit-testable
/// and safe to use from any thread (no UI, no SwiftData, no networking).
let package = Package(
    name: "GuapoCore",
    platforms: [.iOS("26.0"), .macOS("15.0")],
    products: [
        .library(name: "GuapoCore", targets: ["GuapoCore"]),
    ],
    targets: [
        .target(
            name: "GuapoCore",
            // Always optimized, Debug builds included: the touch-up's pixel
            // loops take ~0.6 s optimized and ~25 s without, which would make
            // the Simulator and Xcode's Run unusable for adding a piece.
            swiftSettings: [.unsafeFlags(["-O"])]
        ),
        .testTarget(name: "GuapoCoreTests", dependencies: ["GuapoCore"]),
    ]
)
