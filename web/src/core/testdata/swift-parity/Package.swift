// swift-tools-version: 6.0
// Prints GuapoCore's answers for fixed inputs, for the TypeScript port's
// swift-parity test. See Sources/Parity/main.swift for how to re-record.
import PackageDescription

let package = Package(
    name: "Parity",
    platforms: [.macOS("15.0")],
    dependencies: [.package(path: "../../../../../ios/Packages/GuapoCore")],
    targets: [
        .executableTarget(name: "Parity", dependencies: [.product(name: "GuapoCore", package: "GuapoCore")]),
    ]
)
