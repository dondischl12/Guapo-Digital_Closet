import Foundation
import GuapoCore
import Observation
import OSLog

/// Your fit profile: height and body notes that shape every outfit.
@Observable
final class FitProfileStore {
    private(set) var profile: FitProfile = .empty
    private(set) var phase: LoadPhase = .idle

    @ObservationIgnored private let backend: any ClosetBackend
    @ObservationIgnored private let cache: ClosetCache?
    @ObservationIgnored private var userID: UUID?
    @ObservationIgnored private var refreshTask: Task<Void, Never>?
    /// Bumped by `reset()`; see `ClosetStore` for the pattern.
    @ObservationIgnored private var epoch = 0
    /// Bumped when a save starts and ends, so an overlapping refresh can't undo it.
    @ObservationIgnored private var saves = 0
    @ObservationIgnored private var savesInFlight = 0

    init(backend: any ClosetBackend, cache: ClosetCache?) {
        self.backend = backend
        self.cache = cache
    }

    func activate(for userID: UUID) async {
        if self.userID != userID {
            reset()
            self.userID = userID
            if let cached = cache?.value(FitProfile.self, for: ClosetCache.Key.fitProfile(userID)) {
                profile = cached
                phase = .loaded
            }
        }
        await refresh()
    }

    func reset() {
        epoch += 1
        refreshTask?.cancel()
        refreshTask = nil
        userID = nil
        profile = .empty
        phase = .idle
    }

    /// Concurrent calls share one request.
    func refresh() async {
        if let refreshTask { return await refreshTask.value }
        let task = Task { await performRefresh() }
        refreshTask = task
        await task.value
        if refreshTask == task { refreshTask = nil }
    }

    private func performRefresh() async {
        let epoch = epoch
        let savesBefore = saves
        if phase != .loaded { phase = .loading }
        do {
            // No row yet means nobody has saved one: that's an empty profile, not an error.
            let fetched = try await backend.fetchFitProfile() ?? .empty
            // Signed out, or saved while this was out: what's here is newer.
            guard epoch == self.epoch, saves == savesBefore, savesInFlight == 0 else { return }
            profile = fetched
            phase = .loaded
            persist()
        } catch is CancellationError {
            return
        } catch {
            guard epoch == self.epoch else { return }
            Log.sync.error("Fit profile refresh failed: \(error.localizedDescription, privacy: .public)")
            phase = .failed(.from(error, while: "load your fit profile"))
        }
    }

    func save(_ newProfile: FitProfile) async throws {
        var cleaned = newProfile
        cleaned.notes = Self.clean(newProfile.notes)
        let epoch = epoch
        saves &+= 1
        savesInFlight += 1
        defer {
            saves &+= 1
            savesInFlight -= 1
        }
        try await backend.saveFitProfile(cleaned)
        guard epoch == self.epoch else { return }
        profile = cleaned
        phase = .loaded
        persist()
    }

    /// Trimmed, de-duplicated (case-insensitively), in the order written.
    static func clean(_ notes: [String]) -> [String] {
        var seen = Set<String>()
        return notes
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty && seen.insert($0.lowercased()).inserted }
            .prefix(FitProfile.maxNotes)
            .map(\.self)
    }

    private func persist() {
        guard let userID, let cache else { return }
        cache.set(profile, for: ClosetCache.Key.fitProfile(userID))
    }
}
