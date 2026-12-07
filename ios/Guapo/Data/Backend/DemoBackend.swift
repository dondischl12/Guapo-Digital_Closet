import Foundation
import GuapoCore

/// An in-memory backend seeded with the sample closet. Runs the whole app
/// with no Supabase project: first launch without Secrets.xcconfig, SwiftUI
/// previews, and UI tests. Nothing persists between launches.
final class DemoBackend: AuthService, ClosetBackend {
    static let demoUserID = UUID(uuidString: "0C0A7000-0000-4000-8000-0000000000FF")!

    private var items: [Item]
    private var stats: [UUID: WearStats]
    private var profile: FitProfile
    private var photos: [String: Data] = [:]
    private var wearLog: [WearLogEntry] = []
    /// Simulated network latency, so loading states are visible in demo mode.
    private let latency: Duration
    private let authContinuation: AsyncStream<AuthSnapshot>.Continuation
    private let authStream: AsyncStream<AuthSnapshot>
    private var signedIn = true

    init(snapshot: SampleCloset.Snapshot = SampleCloset.snapshot(), latency: Duration = .milliseconds(350)) {
        items = snapshot.items
        stats = snapshot.stats
        profile = snapshot.fitProfile
        self.latency = latency
        (authStream, authContinuation) = AsyncStream.makeStream(bufferingPolicy: .bufferingNewest(1))
        authContinuation.yield(currentSnapshot)
    }

    private var currentSnapshot: AuthSnapshot {
        signedIn ? AuthSnapshot(userID: Self.demoUserID, email: "demo@guapo.app") : .signedOut
    }

    private func pause() async throws {
        if latency > .zero { try await Task.sleep(for: latency) }
    }

    // MARK: AuthService

    func authStates() -> AsyncStream<AuthSnapshot> { authStream }

    func sendCode(to _: String) async throws {
        try await pause()
    }

    func verify(email _: String, code: String) async throws {
        try await pause()
        guard code.count == 6, code.allSatisfy(\.isNumber) else { throw BackendError.invalidCode }
        signedIn = true
        authContinuation.yield(currentSnapshot)
    }

    func handleRedirect(_: URL) async throws {}

    func signOut() async throws {
        signedIn = false
        authContinuation.yield(currentSnapshot)
    }

    // MARK: ClosetBackend

    func fetchCloset() async throws -> ClosetFetch {
        try await pause()
        return ClosetFetch(items: items.sorted { $0.createdAt > $1.createdAt }, stats: Array(stats.values))
    }

    func fetchWearStats() async throws -> [WearStats] {
        try await pause()
        return Array(stats.values)
    }

    func insert(_ item: Item, aiTags _: ItemTags?) async throws -> Item {
        try await pause()
        items.append(item)
        return item
    }

    func update(_ item: Item) async throws -> Item {
        try await pause()
        guard let index = items.firstIndex(where: { $0.id == item.id }) else { throw BackendError.notFound }
        items[index] = item
        return item
    }

    func setStatus(_ status: ItemStatus, for itemID: UUID) async throws {
        try await pause()
        guard let index = items.firstIndex(where: { $0.id == itemID }) else { throw BackendError.notFound }
        items[index].status = status
    }

    func delete(_ item: Item) async throws {
        try await pause()
        // Row only, like the real backend: the store deletes the photos next.
        items.removeAll { $0.id == item.id }
        stats[item.id] = nil
    }

    func logWear(itemIDs: [UUID], on day: CalendarDay) async throws -> WearLogEntry {
        try await pause()
        let ids = Array(Set(itemIDs)).sorted { $0.uuidString < $1.uuidString }
        // Same contract as the SQL function: logging the same look twice in a day is a no-op.
        if let existing = wearLog.first(where: { $0.wornOn == day && $0.itemIDs == ids }) {
            return existing
        }
        for id in ids {
            stats[id] = (stats[id] ?? WearStats(itemID: id, wearCount: 0, lastWornOn: nil)).recordingWear(on: day)
        }
        let entry = WearLogEntry(id: UUID(), wornOn: day, outfitID: UUID(), itemIDs: ids)
        wearLog.append(entry)
        return entry
    }

    func uploadPhotos(original: Data, cutout: Data, for item: Item) async throws {
        try await pause()
        photos[item.imagePath] = original
        photos[item.cutoutPath] = cutout
    }

    func deletePhotos(at paths: [String]) async throws {
        for path in paths { photos[path] = nil }
    }

    func downloadPhoto(at path: String) async throws -> Data {
        try await pause()
        guard let data = photos[path] else { throw BackendError.notFound }
        return data
    }

    func tag(jpeg _: Data) async throws -> TagItemResponse {
        // A model call takes a moment; with simulated latency off (tests), so does this.
        if latency > .zero { try await Task.sleep(for: .seconds(1.2)) }
        // Demo mode has no model: return a believable, clearly generic suggestion.
        let tags = ItemTags(
            name: "New piece",
            category: .top,
            subcategory: "t-shirt",
            colors: [.white],
            pattern: .solid,
            formality: 2,
            seasons: [.spring, .summer],
            warmth: 2,
            fit: .regular,
            vibes: [.minimal],
            fabric: "cotton",
            brand: nil
        )
        return TagItemResponse(tags: tags, model: "demo", attempts: 1, latencyMs: 1200)
    }

    func fetchFitProfile() async throws -> FitProfile? {
        try await pause()
        return profile
    }

    func saveFitProfile(_ profile: FitProfile) async throws {
        try await pause()
        self.profile = profile
    }
}
