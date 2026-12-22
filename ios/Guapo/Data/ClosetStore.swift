import Foundation
import GuapoCore
import Observation
import OSLog

/// Loading state for a store, as screens show it.
enum LoadPhase: Equatable {
    case idle
    case loading
    case loaded
    case failed(UserFacingError)
}

/// The closet as the app sees it: items, wear stats and every change to them.
///
/// Edits are optimistic: the UI updates first, the server second, and a
/// failure rolls the change back and rethrows so the screen can say why.
@Observable
final class ClosetStore {
    private(set) var items: [Item] = []
    private(set) var stats: [UUID: WearStats] = [:]
    private(set) var phase: LoadPhase = .idle
    /// True once data from the server (not just the cache) has arrived this session.
    private(set) var isFresh = false

    @ObservationIgnored let backend: any ClosetBackend
    @ObservationIgnored private let cache: ClosetCache?
    @ObservationIgnored private var userID: UUID?
    @ObservationIgnored private var refreshTask: Task<Void, Never>?
    /// Bumped by `reset()`. Work that started under an older epoch belongs to
    /// a signed-out account and must not touch state when it finishes.
    @ObservationIgnored private var epoch = 0
    /// Bumped when a local change starts and when it finishes, so a refresh can
    /// tell that its snapshot may predate a change and must not overwrite it.
    @ObservationIgnored private var changes = 0
    /// Changes still waiting on the server. A refresh answer that arrives while
    /// one is pending may not include it, so it isn't applied.
    @ObservationIgnored private var changesInFlight = 0
    /// Photos whose item is gone but whose files couldn't be deleted (offline).
    /// Retried after each successful refresh, so the bucket doesn't fill with orphans.
    @ObservationIgnored private(set) var orphanedPhotos: Set<String> = []

    init(backend: any ClosetBackend, cache: ClosetCache?) {
        self.backend = backend
        self.cache = cache
    }

    // MARK: Lifecycle

    /// Shows the cached closet immediately, then refreshes from the server.
    func activate(for userID: UUID) async {
        if self.userID != userID {
            reset()
            self.userID = userID
            if let snapshot = cache?.value(ClosetSnapshot.self, for: ClosetCache.Key.closet(userID)) {
                apply(items: snapshot.items, stats: snapshot.stats)
                phase = .loaded
            }
            orphanedPhotos = cache?.value(Set<String>.self, for: ClosetCache.Key.orphanedPhotos(userID)) ?? []
        }
        await refresh()
    }

    func reset() {
        epoch += 1
        refreshTask?.cancel()
        refreshTask = nil
        userID = nil
        items = []
        stats = [:]
        orphanedPhotos = []
        phase = .idle
        isFresh = false
    }

    /// Concurrent calls share one request.
    func refresh() async {
        if let refreshTask { return await refreshTask.value }
        let task = Task { await performRefresh() }
        refreshTask = task
        await task.value
        // A reset may have started a newer refresh meanwhile; that one stays shared.
        if refreshTask == task { refreshTask = nil }
    }

    private func performRefresh() async {
        let epoch = epoch
        if items.isEmpty { phase = .loading }
        do {
            // A change made while the request was out could be missing from its
            // answer: ask again once, and if changes keep coming, keep what's on
            // screen (it already shows them) rather than roll them back.
            for _ in 0..<2 {
                let changesBefore = changes
                let fetched = try await backend.fetchCloset()
                guard epoch == self.epoch else { return }
                guard changes == changesBefore, changesInFlight == 0 else { continue }
                apply(items: fetched.items, stats: fetched.stats)
                isFresh = true
                persist()
                break
            }
            phase = .loaded
        } catch is CancellationError {
            return
        } catch {
            guard epoch == self.epoch else { return }
            Log.sync.error("Closet refresh failed: \(error.localizedDescription, privacy: .public)")
            // With cached items on screen, stay quiet-ish: the screen shows a banner, not an empty state.
            phase = .failed(.from(error, while: "load your closet"))
            return
        }
        await retryOrphanedPhotos()
    }

    // MARK: Queries

    func item(_ id: UUID) -> Item? {
        items.first { $0.id == id }
    }

    func stats(for id: UUID) -> WearStats? {
        stats[id]
    }

    func summary(today: CalendarDay) -> ClosetSummary {
        ClosetSummary(items: items, stats: stats, today: today)
    }

    func lookBuilder(today: CalendarDay) -> LookBuilder {
        LookBuilder(items: items, stats: stats, today: today)
    }

    // MARK: Changes

    /// Uploads the photos first, then inserts the row, so a saved item never
    /// points at missing files. A failed insert cleans up its uploads.
    @discardableResult
    func add(_ item: Item, aiTags: ItemTags?, original: Data, cutout: Data) async throws -> Item {
        try await change { epoch in
            try await backend.uploadPhotos(original: original, cutout: cutout, for: item)
            do {
                let saved = try await backend.insert(item, aiTags: aiTags)
                guard epoch == self.epoch else { return saved }
                items.removeAll { $0.id == saved.id }
                items.insert(saved, at: 0)
                persist()
                return saved
            } catch {
                await removePhotos([item.imagePath, item.cutoutPath], epoch: epoch)
                throw error
            }
        }
    }

    /// A fresh path invalidates caches on other devices. Change only the
    /// cutout column, preserving concurrent edits to tags and wear history.
    func saveStudio(_ photo: Data, for item: Item) async throws -> String {
        guard let studio = backend as? any StudioBackend, self.item(item.id)?.cutoutPath == item.cutoutPath,
              let slash = item.cutoutPath.lastIndex(of: "/") else { throw BackendError.notFound }
        let path = String(item.cutoutPath[...slash]) + "studio-" + UUID().uuidString.lowercased() + ".png"
        return try await change { epoch in
            try await backend.replacePhoto(photo, at: path)
            guard self.epoch == epoch else { throw CancellationError() }
            let saved = try await studio.setCutout(path, for: item)
            guard self.epoch == epoch else { throw CancellationError() }
            replace(saved)
            persist()
            if item.cutoutPath != item.imagePath { await removePhotos([item.cutoutPath], epoch: epoch) }
            guard self.epoch == epoch else { throw CancellationError() }
            return path
        }
    }

    func update(_ item: Item) async throws {
        guard let previous = self.item(item.id) else { throw BackendError.notFound }
        try await change { epoch in
            replace(item)
            do {
                let saved = try await backend.update(item)
                guard epoch == self.epoch else { return }
                replace(saved)
                persist()
            } catch {
                if epoch == self.epoch { replace(previous) }
                throw error
            }
        }
    }

    func setStatus(_ status: ItemStatus, for id: UUID) async throws {
        guard var item = item(id), item.status != status else { return }
        try await change { epoch in
            let previous = item.status
            item.status = status
            replace(item)
            do {
                try await backend.setStatus(status, for: id)
                guard epoch == self.epoch else { return }
                persist()
            } catch {
                if epoch == self.epoch {
                    item.status = previous
                    replace(item)
                }
                throw error
            }
        }
    }

    /// Removes the row, then its photos. Photos that can't go now (offline)
    /// are queued and retried after the next successful refresh.
    func delete(_ item: Item) async throws {
        guard let index = items.firstIndex(where: { $0.id == item.id }) else { return }
        try await change { epoch in
            items.remove(at: index)
            let previousStats = stats[item.id]
            stats[item.id] = nil
            do {
                try await backend.delete(item)
            } catch {
                if epoch == self.epoch {
                    items.insert(item, at: min(index, items.count))
                    stats[item.id] = previousStats
                }
                throw error
            }
            guard epoch == self.epoch else { return }
            persist()
            await removePhotos([item.imagePath, item.cutoutPath], epoch: epoch)
        }
    }

    /// Logs a worn look. Shows the new counts at once, then reconciles with the
    /// server (which ignores a repeat of the same look on the same day).
    func logWear(_ itemIDs: [UUID], on day: CalendarDay, meta: OutfitMeta = .none) async throws {
        try await change { epoch in
            let previous = stats
            for id in Set(itemIDs) {
                stats[id] = (stats[id] ?? WearStats(itemID: id, wearCount: 0, lastWornOn: nil)).recordingWear(on: day)
            }
            do {
                _ = try await backend.logWear(itemIDs: itemIDs, on: day, meta: meta)
            } catch {
                if epoch == self.epoch { stats = previous }
                throw error
            }
            let fresh = try? await backend.fetchWearStats()
            guard epoch == self.epoch else { return }
            if let fresh { stats = Self.index(fresh) }
            persist()
        }
    }

    // MARK: Private

    /// Runs a local change, marking it as in progress for the whole time so an
    /// overlapping refresh can't roll it back, and handing it the epoch it
    /// started in so it can tell when a sign-out happened while it waited.
    private func change<T>(_ body: (_ epoch: Int) async throws -> T) async rethrows -> T {
        changes &+= 1
        changesInFlight += 1
        defer {
            changes &+= 1
            changesInFlight -= 1
        }
        return try await body(epoch)
    }

    private func removePhotos(_ paths: [String], epoch: Int) async {
        do {
            try await backend.deletePhotos(at: paths)
        } catch {
            guard epoch == self.epoch else { return }
            Log.sync.notice("Couldn't delete \(paths.count) photo(s) yet; will retry")
            orphanedPhotos.formUnion(paths)
            persistOrphans()
        }
    }

    private func retryOrphanedPhotos() async {
        guard !orphanedPhotos.isEmpty else { return }
        let epoch = epoch
        let paths = orphanedPhotos
        do {
            try await backend.deletePhotos(at: paths.sorted())
        } catch {
            return // Next refresh.
        }
        guard epoch == self.epoch else { return }
        orphanedPhotos.subtract(paths)
        persistOrphans()
    }

    private func persistOrphans() {
        guard let userID, let cache else { return }
        cache.set(orphanedPhotos, for: ClosetCache.Key.orphanedPhotos(userID))
    }

    private func apply(items: [Item], stats: [WearStats]) {
        self.items = items
        self.stats = Self.index(stats)
    }

    private func replace(_ item: Item) {
        guard let index = items.firstIndex(where: { $0.id == item.id }) else { return }
        items[index] = item
    }

    private func persist() {
        guard let userID, let cache else { return }
        cache.set(ClosetSnapshot(items: items, stats: Array(stats.values)), for: ClosetCache.Key.closet(userID))
    }

    private static func index(_ stats: [WearStats]) -> [UUID: WearStats] {
        Dictionary(stats.map { ($0.itemID, $0) }, uniquingKeysWith: { first, _ in first })
    }
}
