import CoreLocation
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
        case uploadPhotos, replacePhoto, deletePhotos, downloadPhoto, tag, fetchFitProfile, saveFitProfile
        case style, fitCheck, saveFitCheck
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
    private(set) var replacedPhotos: [String: Data] = [:]
    private(set) var savedProfiles: [FitProfile] = []
    private(set) var styleRequests: [StyleRequest] = []
    private(set) var loggedMeta: [OutfitMeta] = []
    private(set) var fitCheckRequests: [FitCheckRequest] = []
    private(set) var savedFitChecks: [FitCheckResult] = []
    /// Answers `style` instead of the demo backend's on-phone stylist.
    var styleAnswer: ((StyleRequest) -> StyleResponse)?
    /// Answers `fitCheck` instead of the demo backend's sample.
    var fitCheckAnswer: ((FitCheckRequest) -> FitCheckResponse)?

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

    func logWear(itemIDs: [UUID], on day: CalendarDay, meta: OutfitMeta) async throws -> WearLogEntry {
        try perform(.logWear)
        loggedMeta.append(meta)
        try await answer(.logWear)
        return try await demo.logWear(itemIDs: itemIDs, on: day, meta: meta)
    }

    func uploadPhotos(original: Data, cutout: Data, for item: Item) async throws {
        try perform(.uploadPhotos)
        try await demo.uploadPhotos(original: original, cutout: cutout, for: item)
    }

    func replacePhoto(_ data: Data, at path: String) async throws {
        try perform(.replacePhoto)
        replacedPhotos[path] = data
        try await demo.replacePhoto(data, at: path)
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

    func style(_ request: StyleRequest) async throws -> StyleResponse {
        try perform(.style)
        styleRequests.append(request)
        try await answer(.style)
        if let styleAnswer { return styleAnswer(request) }
        return try await demo.style(request)
    }

    func fitCheck(_ request: FitCheckRequest) async throws -> FitCheckResponse {
        try perform(.fitCheck)
        fitCheckRequests.append(request)
        try await answer(.fitCheck)
        if let fitCheckAnswer { return fitCheckAnswer(request) }
        return try await demo.fitCheck(request)
    }

    func saveFitCheck(_ result: FitCheckResult) async throws {
        try perform(.saveFitCheck)
        savedFitChecks.append(result)
        try await answer(.saveFitCheck)
        try await demo.saveFitCheck(result)
    }
}

/// Open-Meteo answers on demand: today's hours at a set feels-like range.
final nonisolated class StubWeatherFetcher: WeatherFetching, @unchecked Sendable {
    private let lock = NSLock()
    private var low = 18.0
    private var high = 22.0
    private var rain = 0
    private(set) var requests: [URL] = []

    func set(low: Double, high: Double, rain: Int = 0) {
        lock.withLock {
            self.low = low
            self.high = high
            self.rain = rain
        }
    }

    func data(from url: URL) async throws -> Data {
        let (low, high, rain) = lock.withLock {
            requests.append(url)
            return (self.low, self.high, self.rain)
        }
        let start = CalendarDay.today().startDate()
        let hours = Array(0..<24)
        let body: [String: Any] = ["hourly": [
            "time": hours.map { start.addingTimeInterval(Double($0) * 3600).timeIntervalSince1970 },
            "temperature_2m": hours.map { _ in high },
            "apparent_temperature": hours.map { $0 < 12 ? low : high },
            "precipitation_probability": hours.map { _ in rain },
            "weather_code": hours.map { _ in rain >= 50 ? 61 : 3 },
            "wind_speed_10m": hours.map { _ in 10.0 },
        ]]
        return try JSONSerialization.data(withJSONObject: body)
    }
}

/// Always somewhere in Boston.
struct StubLocator: Locating {
    var error: (any Error)?

    func approximateLocation() async throws -> CLLocationCoordinate2D {
        if let error { throw error }
        return CLLocationCoordinate2D(latitude: 42.3601, longitude: -71.0589)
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

/// A repeatable 0–31 jitter that looks like a photo's fabric grain. Smooth test gradients are
/// something plain PNG already squeezes to almost nothing, which real photos never are; this
/// mixes the bits so no pattern repeats for deflate to find.
func fabricGrain(x: Int, y: Int) -> Int {
    var bits = UInt32(truncatingIfNeeded: x &* 73_856_093 ^ y &* 19_349_663)
    bits = (bits ^ (bits >> 16)) &* 0x045D_9F3B
    bits ^= bits >> 16
    return Int(bits & 31)
}
