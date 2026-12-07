import OSLog

/// Unified logging. View in Console.app (filter on subsystem `app.guapo`) or
/// Xcode's console. Never log tokens, emails or image data.
nonisolated enum Log {
    static let subsystem = "app.guapo"

    static let app = Logger(subsystem: subsystem, category: "app")
    static let auth = Logger(subsystem: subsystem, category: "auth")
    static let sync = Logger(subsystem: subsystem, category: "sync")
    static let images = Logger(subsystem: subsystem, category: "images")
    static let capture = Logger(subsystem: subsystem, category: "capture")
}
