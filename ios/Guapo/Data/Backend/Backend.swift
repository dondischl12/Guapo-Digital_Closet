import Foundation
import GuapoCore

/// Who is signed in, as far as the app cares.
nonisolated struct AuthSnapshot: Equatable, Sendable {
    let userID: UUID?
    let email: String?

    static let signedOut = AuthSnapshot(userID: nil, email: nil)
}

/// Sign-in by emailed code or magic link.
///
/// Swift note: a `protocol` is an interface (like a Python Protocol/ABC). The
/// app talks only to these protocols, so Supabase and the in-memory demo
/// backend are interchangeable, and previews and tests never touch the network.
@MainActor
protocol AuthService: AnyObject {
    /// Emits the current state immediately, then every change.
    func authStates() -> AsyncStream<AuthSnapshot>
    func sendCode(to email: String) async throws
    func verify(email: String, code: String) async throws
    func handleRedirect(_ url: URL) async throws
    func signOut() async throws
}

/// Items and their wear stats, fetched together.
nonisolated struct ClosetFetch: Sendable {
    let items: [Item]
    let stats: [WearStats]
}

/// Optional photo editing for connected closets.
@MainActor
protocol StudioBackend: AnyObject {
    func setCutout(_ path: String, for item: Item) async throws -> Item
    func reshoot(jpeg: Data) async throws -> Data
}

@MainActor
protocol ClosetBackend: AnyObject {
    /// Items (newest first) and wear stats, fetched concurrently.
    func fetchCloset() async throws -> ClosetFetch
    func fetchWearStats() async throws -> [WearStats]
    func insert(_ item: Item, aiTags: ItemTags?) async throws -> Item
    func update(_ item: Item) async throws -> Item
    func setStatus(_ status: ItemStatus, for itemID: UUID) async throws
    /// Deletes the row only; `ClosetStore` removes the photos after it, so a
    /// failure there can be queued and retried instead of forgotten.
    func delete(_ item: Item) async throws
    /// `meta` names the look on its `outfits` row (occasion, name, reason, weather).
    func logWear(itemIDs: [UUID], on day: CalendarDay, meta: OutfitMeta) async throws -> WearLogEntry

    func uploadPhotos(original: Data, cutout: Data, for item: Item) async throws
    /// Overwrites one of the caller's photos (the same picture, stored smaller).
    func replacePhoto(_ data: Data, at path: String) async throws
    func deletePhotos(at paths: [String]) async throws
    func downloadPhoto(at path: String) async throws -> Data

    func tag(jpeg: Data) async throws -> TagItemResponse

    func fetchFitProfile() async throws -> FitProfile?
    func saveFitProfile(_ profile: FitProfile) async throws

    /// Outfits from the stylist model, by ref. The caller checks and reranks them.
    func style(_ request: StyleRequest) async throws -> StyleResponse
    /// A mirror photo read by the model. The photo is not stored anywhere.
    func fitCheck(_ request: FitCheckRequest) async throws -> FitCheckResponse
    /// Keeps the written result of a fit check (never the photo).
    func saveFitCheck(_ result: FitCheckResult) async throws
}
