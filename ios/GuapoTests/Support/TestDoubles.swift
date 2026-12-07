import Foundation
import GuapoCore
import UIKit
@testable import Guapo

let testUserID = DemoBackend.demoUserID

/// The in-memory demo backend, with switches: any operation can be told to
/// fail, and every call is recorded so tests can check what reached the server.
final class ScriptedBackend: ClosetBackend {
    enum Operation: Hashable {
        case fetchCloset, fetchWearStats, insert, update, setStatus, delete, logWear
        case uploadPhotos, deletePhotos, downloadPhoto, tag, fetchFitProfile, saveFitProfile
    }

    let demo: DemoBackend
    /// Operations that throw this error instead of reaching the demo backend.
    var failures: [Operation: any Error] = [:]
    /// Holds each closet fetch open this long, so concurrent calls overlap.
    /// Like a real server, the fetch reads the data first and answers later,
    /// so a change made meanwhile is missing from its answer.
    var fetchDelay: Duration = .zero
    /// How long other operations take. Reads read at once and answer after the
    /// delay; writes land on the server only after it, like a request in transit.
    var delays: [Operation: Duration] = [:]
    /// What `fetchFitProfile` returns; nil defers to the demo backend.
    var fitProfile: FitProfile??
    private(set) var calls: [Operation] = []
    private(set) var deletedPhotoPaths: [String] = []
    private(set) var savedProfiles: [FitProfile] = []

    init(snapshot: SampleCloset.Snapshot = SampleCloset.snapshot()) {
        demo = DemoBackend(snapshot: snapshot, latency: .zero)
    }

    func count(_ operation: Operation) -> Int {
        calls.count { $0 == operation }
    }

    private func perform(_ operation: Operation) throws {
        calls.append(operation)
        if let error = failures[operation] { throw error }
    }

    private func answer(_ operation: Operation) async throws {
        if let delay = delays[operation], delay > .zero { try await Task.sleep(for: delay) }
    }

    func fetchCloset() async throws -> ClosetFetch {
        try perform(.fetchCloset)
        let fetched = try await demo.fetchCloset()
        if fetchDelay > .zero { try await Task.sleep(for: fetchDelay) }
        return fetched
    }

    func fetchWearStats() async throws -> [WearStats] {
        try perform(.fetchWearStats)
        return try await demo.fetchWearStats()
    }

    func insert(_ item: Item, aiTags: ItemTags?) async throws -> Item {
        try perform(.insert)
        return try await demo.insert(item, aiTags: aiTags)
    }

    func update(_ item: Item) async throws -> Item {
        try perform(.update)
        return try await demo.update(item)
    }

    func setStatus(_ status: ItemStatus, for itemID: UUID) async throws {
        try perform(.setStatus)
        try await answer(.setStatus)
        try await demo.setStatus(status, for: itemID)
    }

    func delete(_ item: Item) async throws {
        try perform(.delete)
        try await demo.delete(item)
    }

    func logWear(itemIDs: [UUID], on day: CalendarDay) async throws -> WearLogEntry {
        try perform(.logWear)
        try await answer(.logWear)
        return try await demo.logWear(itemIDs: itemIDs, on: day)
    }

    func uploadPhotos(original: Data, cutout: Data, for item: Item) async throws {
        try perform(.uploadPhotos)
        try await demo.uploadPhotos(original: original, cutout: cutout, for: item)
    }

    func deletePhotos(at paths: [String]) async throws {
        try perform(.deletePhotos)
        deletedPhotoPaths += paths
        try await demo.deletePhotos(at: paths)
    }

    func downloadPhoto(at path: String) async throws -> Data {
        try perform(.downloadPhoto)
        return try await demo.downloadPhoto(at: path)
    }

    func tag(jpeg: Data) async throws -> TagItemResponse {
        try perform(.tag)
        return try await demo.tag(jpeg: jpeg)
    }

    func fetchFitProfile() async throws -> FitProfile? {
        try perform(.fetchFitProfile)
        let fetched: FitProfile? = if let fitProfile { fitProfile } else { try await demo.fetchFitProfile() }
        try await answer(.fetchFitProfile)
        return fetched
    }

    func saveFitProfile(_ profile: FitProfile) async throws {
        try perform(.saveFitProfile)
        savedProfiles.append(profile)
        try await answer(.saveFitProfile)
        try await demo.saveFitProfile(profile)
    }
}

/// Sign-in that answers however a test needs it to.
final class StubAuth: AuthService {
    var sendError: (any Error)?
    var verifyError: (any Error)?
    private(set) var sentTo: [String] = []
    private(set) var verified: [(email: String, code: String)] = []

    func authStates() -> AsyncStream<AuthSnapshot> {
        AsyncStream { $0.yield(.signedOut) }
    }

    func sendCode(to email: String) async throws {
        sentTo.append(email)
        if let sendError { throw sendError }
    }

    func verify(email: String, code: String) async throws {
        verified.append((email, code))
        if let verifyError { throw verifyError }
    }

    func handleRedirect(_: URL) async throws {}

    func signOut() async throws {}
}

/// A UserDefaults domain of its own, deleted when the test lets go of it.
final nonisolated class ScratchDefaults: @unchecked Sendable {
    let suiteName = "app.guapo.tests.\(UUID().uuidString)"
    let defaults: UserDefaults

    init() {
        defaults = UserDefaults(suiteName: suiteName)!
    }

    deinit {
        defaults.removePersistentDomain(forName: suiteName)
    }
}

/// Waits for state that settles in tasks the test doesn't own (auth streams,
/// activation). Returns false on timeout so `#expect` can report it.
func eventually(timeout: Duration = .seconds(3), _ condition: () -> Bool) async -> Bool {
    let deadline = ContinuousClock.now.advanced(by: timeout)
    while !condition() {
        guard ContinuousClock.now < deadline else { return false }
        try? await Task.sleep(for: .milliseconds(5))
    }
    return true
}

extension Item {
    /// A plain piece in the owner's storage folder; override what a test cares about.
    static func fixture(
        name: String = "Test piece",
        category: GarmentCategory = .top,
        colors: [GarmentColor] = [.white],
        pattern: GarmentPattern? = .solid,
        formality: Int? = 2,
        fit: GarmentFit? = .regular,
        status: ItemStatus = .available,
        createdAt: Date = .now
    ) -> Item {
        let id = UUID()
        let folder = "\(testUserID.lowercasedString)/items/\(id.lowercasedString)"
        return Item(
            id: id,
            createdAt: createdAt,
            imagePath: "\(folder)/original.jpg",
            cutoutPath: "\(folder)/cutout.png",
            name: name,
            category: category,
            colors: colors,
            pattern: pattern,
            formality: formality,
            fit: fit,
            status: status
        )
    }
}

extension SampleCloset.Snapshot {
    func item(named name: String) -> Item {
        guard let item = items.first(where: { $0.name == name }) else {
            preconditionFailure("No sample piece named \(name)")
        }
        return item
    }
}

/// A real JPEG: a dark tee-ish shape on a light ground, enough for the lift
/// pipeline (which falls back to the whole photo where Vision can't run).
func samplePhotoJPEG(size: CGSize = CGSize(width: 600, height: 800)) -> Data {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let image = UIGraphicsImageRenderer(size: size, format: format).image { context in
        UIColor(white: 0.94, alpha: 1).setFill()
        context.fill(CGRect(origin: .zero, size: size))
        UIColor(red: 0.12, green: 0.16, blue: 0.3, alpha: 1).setFill()
        context.fill(CGRect(x: size.width * 0.2, y: size.height * 0.2, width: size.width * 0.6, height: size.height * 0.6))
    }
    return image.jpegData(compressionQuality: 0.9)!
}
