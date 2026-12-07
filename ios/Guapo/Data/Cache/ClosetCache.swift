import Foundation
import GuapoCore
import OSLog
import SwiftData

/// One cached JSON document (a user's closet, a user's fit profile).
///
/// The server is the source of truth; this is a read-through cache so the app
/// opens instantly, works offline for browsing, and survives relaunches.
/// Storing whole JSON documents keeps SwiftData's schema tiny and stable:
/// model changes in GuapoCore never need a SwiftData migration.
@Model
final class CacheEntry {
    #Unique<CacheEntry>([\.key])

    var key: String
    var payload: Data
    var updatedAt: Date

    init(key: String, payload: Data, updatedAt: Date = .now) {
        self.key = key
        self.payload = payload
        self.updatedAt = updatedAt
    }
}

/// What the closet cache stores per user.
nonisolated struct ClosetSnapshot: Codable, Sendable {
    var items: [Item]
    var stats: [WearStats]
}

/// A small typed key-value layer over SwiftData.
final class ClosetCache {
    enum Key {
        static func closet(_ userID: UUID) -> String { "closet.\(userID.lowercasedString)" }
        static func fitProfile(_ userID: UUID) -> String { "fit-profile.\(userID.lowercasedString)" }
        static func orphanedPhotos(_ userID: UUID) -> String { "orphaned-photos.\(userID.lowercasedString)" }
    }

    /// Held strongly on purpose: a ModelContext does not retain its container,
    /// and fetching through a context whose container was freed traps.
    private let container: ModelContainer
    private let context: ModelContext
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()

    init(container: ModelContainer) {
        self.container = container
        context = container.mainContext
        context.autosaveEnabled = false
    }

    /// The on-disk container. Falls back to memory if the store can't open
    /// (e.g. a corrupt file): a cache must never block launch.
    static func makeContainer(inMemory: Bool = false) -> ModelContainer {
        let schema = Schema([CacheEntry.self])
        do {
            let configuration = ModelConfiguration("GuapoCache", schema: schema, isStoredInMemoryOnly: inMemory)
            return try ModelContainer(for: schema, configurations: configuration)
        } catch {
            Log.sync.error("Cache store unavailable, using memory: \(error.localizedDescription, privacy: .public)")
            let configuration = ModelConfiguration(schema: schema, isStoredInMemoryOnly: true)
            // In-memory stores don't touch disk, so this can't fail for the same reason.
            return try! ModelContainer(for: schema, configurations: configuration) // swiftlint:disable:this force_try
        }
    }

    func value<T: Decodable>(_: T.Type, for key: String) -> T? {
        guard let entry = entry(for: key) else { return nil }
        do {
            return try decoder.decode(T.self, from: entry.payload)
        } catch {
            // A model change made the old payload unreadable: drop it, the server has the truth.
            Log.sync.notice("Dropping unreadable cache entry \(key, privacy: .public)")
            context.delete(entry)
            try? context.save()
            return nil
        }
    }

    func set(_ value: some Encodable, for key: String) {
        do {
            let payload = try encoder.encode(value)
            if let entry = entry(for: key) {
                entry.payload = payload
                entry.updatedAt = .now
            } else {
                context.insert(CacheEntry(key: key, payload: payload))
            }
            try context.save()
        } catch {
            Log.sync.error("Cache write failed for \(key, privacy: .public): \(error.localizedDescription, privacy: .public)")
        }
    }

    /// Sign-out: nothing of the previous user stays on the device.
    func removeAll() {
        do {
            try context.delete(model: CacheEntry.self)
            try context.save()
        } catch {
            Log.sync.error("Cache wipe failed: \(error.localizedDescription, privacy: .public)")
        }
    }

    private func entry(for key: String) -> CacheEntry? {
        var descriptor = FetchDescriptor<CacheEntry>(predicate: #Predicate { $0.key == key })
        descriptor.fetchLimit = 1
        return try? context.fetch(descriptor).first
    }
}
