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
    private(set) var fitChecks: [FitCheckResult] = []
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

    func logWear(itemIDs: [UUID], on day: CalendarDay, meta _: OutfitMeta) async throws -> WearLogEntry {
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

    func replacePhoto(_ data: Data, at path: String) async throws {
        try await pause()
        photos[path] = data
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

    // MARK: Stylist

    /// Demo mode has no model: the on-phone stylist answers in the model's
    /// shape, so the whole Today flow (refs, checks, reranking) runs for real.
    func style(_ request: StyleRequest) async throws -> StyleResponse {
        if latency > .zero { try await Task.sleep(for: .seconds(1.6)) }
        let allowed = Set(request.refs.values)
        let pool = CandidatePool(
            items: items.filter { allowed.contains($0.id) },
            stats: stats,
            today: .today(),
            context: request.styleContext,
            profile: profile
        )
        let refs = Dictionary(request.refs.map { ($0.value, $0.key) }, uniquingKeysWith: { first, _ in first })
        var generator = SeededGenerator(seed: .random(in: .min ... .max))
        let outfits = LocalStylist(pool: pool).styledLooks(count: request.count, using: &generator).map { styled in
            var pieces: [String: String] = [:]
            for slot in styled.look.filledSlots {
                if let id = styled.look[slot], let ref = refs[id] { pieces[slot.rawValue] = ref }
            }
            return StyleResponse.Outfit(pieces: pieces, name: styled.name, reason: styled.reason)
        }
        let context = request.styleContext
        let readAs = context.request.map { _ in
            StyleResponse.ReadAs(
                formality: FormalityBounds(context.formality),
                vibes: Vibe.allCases.filter { context.favoredVibes.contains($0) }
            )
        }
        let missing = request.mode == .inspo
            ? [StyleResponse.Missing(slot: nil, description: "Demo mode can't read photos: this is your closest look")]
            : []
        return StyleResponse(outfits: outfits, readAs: readAs, missing: missing, model: "demo")
    }

    /// A sample check built from the pieces you named, so the screen can be
    /// tried without a model. The result says it's a sample.
    func fitCheck(_ request: FitCheckRequest) async throws -> FitCheckResponse {
        if latency > .zero { try await Task.sleep(for: .seconds(2)) }
        let top = request.pieces.first { $0.slot == .top || $0.slot == .fullBody }
        let bottom = request.pieces.first { $0.slot == .bottom }
        let shoes = request.pieces.first { $0.slot == .shoes }
        var points = [
            FitCheckResponse.Point(
                x: 0.5,
                y: 0.3,
                kind: .works,
                title: "Shoulders sit clean",
                detail: "A sample point: a real check reads where seams land on you.",
                fix: nil,
                ref: top?.ref
            ),
        ]
        if let bottom {
            points.append(FitCheckResponse.Point(
                x: 0.48,
                y: 0.55,
                kind: .issue,
                title: "Watch the hem line",
                detail: "Where a top ends against the \(bottom.name.lowercased()) decides your proportions.",
                fix: "Tuck the front to show the waist.",
                ref: top?.ref
            ))
        }
        // One note to keep, so saving can be tried without a model.
        let notes = bottom == nil ? [] : [FitCheckResponse.Note(ref: top?.ref, note: "Sits best with a front tuck.")]
        if let shoes {
            points.append(FitCheckResponse.Point(
                x: 0.5,
                y: 0.92,
                kind: .works,
                title: "Shoes anchor it",
                detail: "The \(shoes.name.lowercased()) set the tone for the rest.",
                fix: nil,
                ref: shoes.ref
            ))
        }
        return FitCheckResponse(
            verdict: bottom == nil ? .works : .adjust,
            headline: bottom == nil ? "Sample check: this one works" : "Sample check: close, with one small fix",
            points: points,
            fitNotes: notes,
            model: "demo"
        )
    }

    func saveFitCheck(_ result: FitCheckResult) async throws {
        try await pause()
        fitChecks.append(result)
    }
}
