import Foundation
import GuapoCore
import Testing
@testable import Guapo

@Suite("Closet store")
struct ClosetStoreTests {
    let backend = ScriptedBackend()
    let store: ClosetStore

    init() {
        store = ClosetStore(backend: backend, cache: nil)
    }

    private func loaded() async -> ClosetStore {
        await store.activate(for: testUserID)
        return store
    }

    // MARK: Loading

    @Test func activateLoadsItemsAndStats() async {
        let store = await loaded()
        #expect(store.items.count == SampleCloset.snapshot().items.count)
        #expect(!store.stats.isEmpty)
        #expect(store.phase == .loaded)
        #expect(store.isFresh)
    }

    @Test func concurrentRefreshesShareOneRequest() async {
        backend.fetchDelay = .milliseconds(80)
        async let first: Void = store.refresh()
        async let second: Void = store.refresh()
        _ = await (first, second)
        #expect(backend.count(.fetchCloset) == 1)
        #expect(!store.items.isEmpty)
    }

    @Test func aFailedRefreshKeepsWhatIsOnScreen() async {
        let store = await loaded()
        let shown = store.items
        backend.failures[.fetchCloset] = BackendError.offline
        await store.refresh()
        #expect(store.items == shown)
        #expect(store.phase == .failed(UserFacingError("You're offline. Couldn't load your closet.")))
    }

    @Test func resetForgetsEverything() async {
        let store = await loaded()
        store.reset()
        #expect(store.items.isEmpty)
        #expect(store.stats.isEmpty)
        #expect(store.phase == .idle)
        #expect(!store.isFresh)
    }

    @Test func aRefreshThatStartedBeforeAChangeDoesNotUndoIt() async throws {
        let store = await loaded()
        let id = try #require(store.items.first { $0.status == .available }?.id)
        backend.fetchDelay = .milliseconds(150)
        async let refreshing: Void = store.refresh()
        // The request is out and has read the closet; its answer is still on the way.
        #expect(await eventually { backend.count(.fetchCloset) == 2 })

        try await store.setStatus(.laundry, for: id)
        await refreshing
        #expect(store.item(id)?.status == .laundry)
        // It noticed and asked again, rather than show the stale answer.
        #expect(backend.count(.fetchCloset) == 3)
    }

    @Test func aRefreshAnsweredWhileAChangeIsPendingDoesNotUndoIt() async throws {
        let store = await loaded()
        let id = try #require(store.items.first { $0.status == .available }?.id)
        backend.delays[.setStatus] = .milliseconds(200)
        async let changing: Void = store.setStatus(.laundry, for: id)
        #expect(await eventually { backend.count(.setStatus) == 1 })

        // The server answers this refresh before the change's own answer arrives.
        await store.refresh()
        #expect(store.item(id)?.status == .laundry)
        try await changing
        #expect(store.item(id)?.status == .laundry)
    }

    @Test func aRefreshThatLandsAfterSignOutIsDropped() async {
        let store = await loaded()
        backend.fetchDelay = .milliseconds(100)
        async let refreshing: Void = store.refresh()
        #expect(await eventually { backend.count(.fetchCloset) == 2 })

        store.reset()
        await refreshing
        #expect(store.items.isEmpty)
        #expect(store.phase == .idle)
    }

    @Test func aChangeThatLandsAfterSignOutIsDropped() async throws {
        let store = await loaded()
        backend.delays[.logWear] = .milliseconds(100)
        let id = store.items[0].id
        async let logging: Void = store.logWear([id], on: .today())
        #expect(await eventually { backend.count(.logWear) == 1 })

        store.reset()
        try await logging
        #expect(store.stats.isEmpty)
        #expect(store.items.isEmpty)
    }

    // MARK: Adding

    @Test func aNewPieceComesFirstWithItsPhotosUploaded() async throws {
        let store = await loaded()
        let piece = Item.fixture(name: "Navy tee")
        let saved = try await store.add(piece, aiTags: nil, original: Data([1, 2]), cutout: Data([3, 4]))
        #expect(saved.id == piece.id)
        #expect(store.items.first?.id == piece.id)
        #expect(try await backend.demo.downloadPhoto(at: piece.cutoutPath) == Data([3, 4]))
        #expect(try #require(backend.calls.firstIndex(of: .uploadPhotos)) < #require(backend.calls.firstIndex(of: .insert)))
    }

    @Test func aFailedInsertCleansUpItsUploads() async {
        let store = await loaded()
        let count = store.items.count
        let piece = Item.fixture()
        backend.failures[.insert] = BackendError.server("insert failed")
        await #expect(throws: BackendError.server("insert failed")) {
            try await store.add(piece, aiTags: nil, original: Data([1]), cutout: Data([2]))
        }
        #expect(store.items.count == count)
        #expect(backend.deletedPhotoPaths == [piece.imagePath, piece.cutoutPath])
    }

    @Test func aFailedUploadNeverInserts() async {
        let store = await loaded()
        backend.failures[.uploadPhotos] = BackendError.offline
        await #expect(throws: BackendError.offline) {
            try await store.add(.fixture(), aiTags: nil, original: Data([1]), cutout: Data([2]))
        }
        #expect(backend.count(.insert) == 0)
    }

    // MARK: Editing

    @Test func updatesApplyAndRollBack() async throws {
        let store = await loaded()
        var edited = store.items[0]
        let originalName = edited.name
        edited.name = "Renamed"

        try await store.update(edited)
        #expect(store.item(edited.id)?.name == "Renamed")

        edited.name = "Renamed again"
        backend.failures[.update] = BackendError.offline
        await #expect(throws: BackendError.offline) { try await store.update(edited) }
        #expect(store.item(edited.id)?.name == "Renamed")
        #expect(originalName != "Renamed")
    }

    @Test func updatingAMissingPieceThrows() async {
        let store = await loaded()
        await #expect(throws: BackendError.notFound) { try await store.update(.fixture()) }
        #expect(backend.count(.update) == 0)
    }

    @Test func statusChangesApplyAndRollBack() async throws {
        let store = await loaded()
        let id = try #require(store.items.first { $0.status == .available }?.id)

        try await store.setStatus(.laundry, for: id)
        #expect(store.item(id)?.status == .laundry)

        backend.failures[.setStatus] = BackendError.offline
        await #expect(throws: BackendError.offline) { try await store.setStatus(.stored, for: id) }
        #expect(store.item(id)?.status == .laundry)
    }

    @Test func settingTheSameStatusSkipsTheServer() async throws {
        let store = await loaded()
        let item = store.items[0]
        try await store.setStatus(item.status, for: item.id)
        #expect(backend.count(.setStatus) == 0)
    }

    @Test func deleteRemovesThePieceAndItsStats() async throws {
        let store = await loaded()
        let worn = try #require(store.items.first { store.stats(for: $0.id) != nil })
        try await store.delete(worn)
        #expect(store.item(worn.id) == nil)
        #expect(store.stats(for: worn.id) == nil)
    }

    @Test func aFailedDeletePutsThePieceBackWhereItWas() async {
        let store = await loaded()
        let index = 3
        let piece = store.items[index]
        let stats = store.stats(for: piece.id)
        backend.failures[.delete] = BackendError.offline
        await #expect(throws: BackendError.offline) { try await store.delete(piece) }
        #expect(store.items[index].id == piece.id)
        #expect(store.stats(for: piece.id) == stats)
        #expect(backend.count(.deletePhotos) == 0)
    }

    @Test func deletingAPieceDeletesItsPhotosAfterTheRow() async throws {
        let store = await loaded()
        let piece = store.items[0]
        try await store.delete(piece)
        #expect(backend.deletedPhotoPaths == [piece.imagePath, piece.cutoutPath])
        #expect(try #require(backend.calls.firstIndex(of: .delete)) < #require(backend.calls.firstIndex(of: .deletePhotos)))
        #expect(store.orphanedPhotos.isEmpty)
    }

    @Test func photosThatCouldNotBeDeletedAreRetriedAfterTheNextRefresh() async throws {
        let cache = ClosetCache(container: ClosetCache.makeContainer(inMemory: true))
        let store = ClosetStore(backend: backend, cache: cache)
        await store.activate(for: testUserID)
        let piece = store.items[0]
        let photos: Set = [piece.imagePath, piece.cutoutPath]

        backend.failures[.deletePhotos] = BackendError.offline
        try await store.delete(piece) // The row is what counts: no error for the user.
        #expect(store.item(piece.id) == nil)
        #expect(store.orphanedPhotos == photos)

        // Remembered across launches, then cleaned up once the server answers.
        backend.failures[.deletePhotos] = nil
        let relaunched = ClosetStore(backend: backend, cache: cache)
        await relaunched.activate(for: testUserID)
        #expect(relaunched.orphanedPhotos.isEmpty)
        #expect(Set(backend.deletedPhotoPaths) == photos)
    }

    // MARK: Wearing

    @Test func loggingAWearCountsOncePerDay() async throws {
        let store = await loaded()
        let today = CalendarDay.today()
        let ids = Array(store.items.prefix(3).map(\.id))
        let before = Dictionary(uniqueKeysWithValues: ids.map { ($0, store.stats(for: $0)?.wearCount ?? 0) })

        try await store.logWear(ids, on: today)
        for id in ids {
            #expect(try store.stats(for: id)?.wearCount == #require(before[id]) + 1)
            #expect(store.stats(for: id)?.lastWornOn == today)
        }

        // The same look again today: the server ignores it, and so do the counts.
        try await store.logWear(ids, on: today)
        for id in ids {
            #expect(try store.stats(for: id)?.wearCount == #require(before[id]) + 1)
        }
    }

    @Test func aFailedWearLogRestoresTheCounts() async {
        let store = await loaded()
        let ids = [store.items[0].id]
        let before = store.stats
        backend.failures[.logWear] = BackendError.offline
        await #expect(throws: BackendError.offline) { try await store.logWear(ids, on: .today()) }
        #expect(store.stats == before)
    }

    // MARK: Offline cache

    @Test func theCachedClosetShowsWhenTheServerCannot() async {
        let cache = ClosetCache(container: ClosetCache.makeContainer(inMemory: true))
        let online = ClosetStore(backend: backend, cache: cache)
        await online.activate(for: testUserID)

        let offlineBackend = ScriptedBackend()
        offlineBackend.failures[.fetchCloset] = BackendError.offline
        let offline = ClosetStore(backend: offlineBackend, cache: cache)
        await offline.activate(for: testUserID)

        #expect(Set(offline.items.map(\.id)) == Set(online.items.map(\.id)))
        #expect(offline.stats == online.stats)
        #expect(!offline.isFresh)
        #expect(offline.phase == .failed(UserFacingError("You're offline. Couldn't load your closet.")))
    }
}

@Suite("Closet cache")
struct ClosetCacheTests {
    let cache = ClosetCache(container: ClosetCache.makeContainer(inMemory: true))

    @Test func valuesRoundTrip() {
        let snapshot = ClosetSnapshot(items: [.fixture(name: "Cached")], stats: [])
        cache.set(snapshot, for: "closet.a")
        #expect(cache.value(ClosetSnapshot.self, for: "closet.a")?.items.first?.name == "Cached")

        cache.set(ClosetSnapshot(items: [], stats: []), for: "closet.a")
        #expect(cache.value(ClosetSnapshot.self, for: "closet.a")?.items.isEmpty == true)
    }

    @Test func keysAreScopedToTheUser() {
        let one = UUID()
        let other = UUID()
        #expect(ClosetCache.Key.closet(one) != ClosetCache.Key.closet(other))
        #expect(ClosetCache.Key.closet(one) != ClosetCache.Key.fitProfile(one))
    }

    @Test func anUnreadableEntryIsDropped() {
        cache.set("not a closet", for: "closet.a")
        #expect(cache.value(ClosetSnapshot.self, for: "closet.a") == nil)
        // Dropped, not just skipped: the old payload is gone too.
        #expect(cache.value(String.self, for: "closet.a") == nil)
    }

    @Test func removeAllLeavesNothing() {
        cache.set(FitProfile.empty, for: "fit-profile.a")
        cache.set(ClosetSnapshot(items: [], stats: []), for: "closet.a")
        cache.removeAll()
        #expect(cache.value(FitProfile.self, for: "fit-profile.a") == nil)
        #expect(cache.value(ClosetSnapshot.self, for: "closet.a") == nil)
    }
}
