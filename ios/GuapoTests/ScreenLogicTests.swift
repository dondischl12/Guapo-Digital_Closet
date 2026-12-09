import CoreGraphics
import Foundation
import GuapoCore
import Testing
@testable import Guapo

@Suite("Fit profile")
struct FitProfileTests {
    let backend = ScriptedBackend()

    @Test func notesAreTrimmedAndDeduplicatedInOrder() {
        let cleaned = FitProfileStore.clean(["  Long torso ", "long torso", "", "   ", "Broad shoulders", "LONG TORSO"])
        #expect(cleaned == ["Long torso", "Broad shoulders"])
    }

    @Test func notesAreCapped() {
        let many = (1...(FitProfile.maxNotes + 5)).map { "Note \($0)" }
        #expect(FitProfileStore.clean(many).count == FitProfile.maxNotes)
    }

    @Test(arguments: [(180, "5′11″"), (152, "5′0″"), (183, "6′0″"), (100, "3′3″")])
    func heightsReadInFeetAndInches(centimeters: Int, expected: String) {
        #expect(FitProfileView.imperial(centimeters) == expected)
    }

    @Test func savingStoresTheCleanedProfile() async throws {
        let store = FitProfileStore(backend: backend, cache: nil)
        await store.activate(for: testUserID)
        try await store.save(FitProfile(heightCm: 180, notes: [" Long torso ", "long torso"]))
        #expect(backend.savedProfiles.last?.notes == ["Long torso"])
        #expect(store.profile.notes == ["Long torso"])
        #expect(store.profile.heightCm == 180)
    }

    @Test func noProfileYetIsAnEmptyProfile() async {
        backend.fitProfile = .some(nil)
        let store = FitProfileStore(backend: backend, cache: nil)
        await store.activate(for: testUserID)
        #expect(store.profile == .empty)
        #expect(store.phase == .loaded)
    }

    @Test func theCachedProfileShowsWhenTheServerCannot() async {
        let cache = ClosetCache(container: ClosetCache.makeContainer(inMemory: true))
        let online = FitProfileStore(backend: backend, cache: cache)
        await online.activate(for: testUserID)

        let offlineBackend = ScriptedBackend()
        offlineBackend.failures[.fetchFitProfile] = BackendError.offline
        let offline = FitProfileStore(backend: offlineBackend, cache: cache)
        await offline.activate(for: testUserID)
        #expect(offline.profile == online.profile)
        #expect(offline.phase == .failed(UserFacingError("You're offline. Couldn't load your fit profile.")))
    }

    @Test func aSaveWinsOverARefreshThatWasAlreadyOut() async throws {
        let store = FitProfileStore(backend: backend, cache: nil)
        await store.activate(for: testUserID)
        backend.delays[.fetchFitProfile] = .milliseconds(150)
        async let refreshing: Void = store.refresh()
        #expect(await eventually { backend.count(.fetchFitProfile) == 2 })

        try await store.save(FitProfile(heightCm: 171, notes: ["Short legs"]))
        await refreshing
        #expect(store.profile.heightCm == 171)
        #expect(store.profile.notes == ["Short legs"])
    }

    @Test func concurrentRefreshesShareOneRequest() async {
        let store = FitProfileStore(backend: backend, cache: nil)
        backend.delays[.fetchFitProfile] = .milliseconds(80)
        async let first: Void = store.refresh()
        async let second: Void = store.refresh()
        _ = await (first, second)
        #expect(backend.count(.fetchFitProfile) == 1)
    }
}

@Suite("Swap sheet leans")
struct SwapFilterTests {
    let plain = Item.fixture(name: "Plain", colors: [.navy], pattern: .solid, formality: 3, fit: .regular)
    let sharp = Item.fixture(name: "Sharp", colors: [.charcoal], formality: 5, fit: .slim)
    let easy = Item.fixture(name: "Easy", colors: [.oatmeal], formality: 3, fit: .relaxed)
    let lounge = Item.fixture(name: "Lounge", colors: [.grey], formality: 1, fit: .regular)
    let loud = Item.fixture(name: "Loud", colors: [.blue], formality: 3)
    let striped = Item.fixture(name: "Striped", colors: [.white], pattern: .stripe, formality: 3)
    let unknown = Item.fixture(name: "Unknown", colors: [], pattern: nil, formality: nil, fit: nil)

    private var all: [Item] { [plain, sharp, easy, lounge, loud, striped, unknown] }

    private func names(_ lean: SwapSheet.Lean, from current: Item? = nil) -> Set<String> {
        Set(SwapSheet.filter(all, lean: lean, relativeTo: current ?? plain).map(\.name))
    }

    @Test func anyKeepsEverything() {
        #expect(names(.any).count == all.count)
    }

    @Test func dressierMeansMoreFormalThanThePieceItReplaces() {
        #expect(names(.dressier) == ["Sharp"])
        #expect(names(.dressier, from: sharp).isEmpty)
    }

    @Test func comfierMeansLessFormalOrARelaxedCut() {
        #expect(names(.comfier) == ["Easy", "Lounge"])
    }

    @Test func bolderMeansColorOrPattern() {
        #expect(names(.bolder) == ["Loud", "Striped"])
    }

    @Test func unknownFormalityCountsAsTheMiddle() {
        let filtered = SwapSheet.filter(all, lean: .dressier, relativeTo: nil).map(\.name)
        #expect(filtered == ["Sharp"])
    }
}

@Suite("Flat-lay tag placement")
struct FlatLayTagTests {
    let stage = CGSize(width: 340, height: 378)
    let inset: CGFloat = 8

    private func placements(_ slots: [OutfitSlot]) -> [FlatLayPlacement] {
        FlatLayLayout.placements(for: slots.map { FlatLayPiece(id: UUID(), slot: $0, aspectRatio: 0.8) })
    }

    private func frame(_ placement: FlatLayPlacement) -> CGRect {
        CGRect(
            x: (placement.center.x - placement.size.x / 2) * stage.width,
            y: (placement.center.y - placement.size.y / 2) * stage.height,
            width: placement.size.x * stage.width,
            height: placement.size.y * stage.height
        )
    }

    private func label(at center: CGPoint, size: CGSize) -> CGRect {
        let width = min(size.width, stage.width - 2 * inset)
        return CGRect(x: center.x - width / 2, y: center.y - size.height / 2, width: width, height: size.height)
    }

    @Test(arguments: [OutfitSlot.outerwear, .top, .bottom, .shoes])
    func theTagStaysOnTheStage(slot: OutfitSlot) {
        let pieces = placements([.outerwear, .top, .bottom, .shoes])
        for width in [80.0, 220, 900] {
            let size = CGSize(width: width, height: 30)
            let center = FlatLayView.tagPosition(size: size, naming: slot, avoiding: pieces, stage: stage)
            let rect = label(at: center, size: size)
            #expect(CGRect(origin: .zero, size: stage).insetBy(dx: inset - 0.5, dy: inset - 0.5).contains(rect))
        }
    }

    /// The collage fills the stage, so only a label that fits beside a narrow
    /// look (shirt over trousers) has a corner to itself; it must find it.
    @Test func aFreeCornerHidesNothing() {
        let pieces = placements([.top, .bottom])
        let size = CGSize(width: 70, height: 30)
        let center = FlatLayView.tagPosition(size: size, naming: .top, avoiding: pieces, stage: stage)
        let rect = label(at: center, size: size)
        #expect(pieces.allSatisfy { !rect.intersects(frame($0)) })
    }

    @Test func aTagWiderThanTheStageIsCentered() {
        let center = FlatLayView.tagPosition(
            size: CGSize(width: 2000, height: 30),
            naming: .top,
            avoiding: placements([.top]),
            stage: stage
        )
        #expect(abs(center.x - stage.width / 2) < 0.5)
    }

    @Test func theEstimateGrowsWithTheText() {
        let short = FlatLayView.estimatedTagSize(for: "Coat · never worn yet")
        let long = FlatLayView.estimatedTagSize(for: "Wide-leg trousers · not worn in 141 days")
        #expect(long.width > short.width)
        #expect(short.height == long.height)
    }
}
