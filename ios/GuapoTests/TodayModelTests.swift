import Foundation
import GuapoCore
import Testing
@testable import Guapo

@Suite("Today")
struct TodayModelTests {
    let snapshot = SampleCloset.snapshot()
    let backend: ScriptedBackend
    let closet: ClosetStore
    let scratch = ScratchDefaults()

    init() async {
        backend = ScriptedBackend(snapshot: snapshot)
        closet = ClosetStore(backend: backend, cache: nil)
        await closet.activate(for: testUserID)
    }

    /// Signed in, with a look built: what the screen sees after launch.
    private func makeToday(seed: UInt64 = 7) -> TodayModel {
        let today = TodayModel(closet: closet, defaults: scratch.defaults, seed: seed)
        today.activate(for: testUserID)
        today.closetDidChange()
        return today
    }

    private func hasBase(_ look: Look) -> Bool {
        look[.fullBody] != nil || (look[.top] != nil && look[.bottom] != nil)
    }

    @Test func aLookIsBuiltOnceTheClosetArrives() {
        let today = makeToday()
        #expect(hasBase(today.look))
        #expect(today.look.itemIDs.allSatisfy { closet.item($0)?.isAvailable == true })
        #expect(!today.name.lead.isEmpty)
        #expect(!today.reason.isEmpty)
    }

    @Test func nothingIsBuiltWhileSignedOut() {
        let today = TodayModel(closet: closet, defaults: scratch.defaults, seed: 1)
        today.closetDidChange()
        #expect(today.look.isEmpty)
    }

    @Test func theLookSurvivesARelaunch() {
        let first = makeToday(seed: 1)
        let relaunched = makeToday(seed: 99)
        #expect(relaunched.look == first.look)
    }

    @Test func aWashedPieceIsReplacedInKind() async throws {
        let today = makeToday()
        let top = snapshot.item(named: "Brown quarter-zip")
        let trousers = snapshot.item(named: "Grey wide-leg trousers")
        today.swap(.top, to: top)
        today.swap(.bottom, to: trousers)
        let shoes = today.look[.shoes]

        try await closet.setStatus(.laundry, for: top.id)
        today.closetDidChange()

        let replacement = try #require(today.look[.top])
        #expect(replacement != top.id)
        #expect(closet.item(replacement)?.isAvailable == true)
        #expect(today.look[.bottom] == trousers.id)
        #expect(today.look[.shoes] == shoes)
    }

    @Test func aWornLookStaysARecord() async throws {
        let today = makeToday()
        try await today.wear()
        let worn = today.look
        let top = try #require(worn[.top] ?? worn[.fullBody])

        // Washing what you wore is expected; the record stays.
        try await closet.setStatus(.laundry, for: top)
        today.closetDidChange()
        #expect(today.look == worn)
        #expect(today.wornToday)

        // Deleting a piece does take it out.
        try await closet.delete(#require(closet.item(top)))
        today.closetDidChange()
        #expect(today.look[.top] != top && today.look[.fullBody] != top)
    }

    @Test func wearingStampsEveryPiece() async throws {
        let today = makeToday()
        try await today.wear()
        try await today.wear()
        #expect(today.wornToday)
        #expect(backend.count(.logWear) == 2)
        for id in today.look.itemIDs {
            #expect(closet.stats(for: id)?.lastWornOn == CalendarDay.today())
        }
    }

    @Test func editingAWornLookClearsTheWornMark() async throws {
        let today = makeToday()
        try await today.wear()
        today.shuffle()
        #expect(!today.wornToday)
    }

    @Test func shufflingWhileALookSavesLeavesTheNewLookUnworn() async throws {
        let today = makeToday()
        backend.delays[.logWear] = .milliseconds(120)
        async let wearing: Void = today.wear()
        #expect(await eventually { backend.count(.logWear) == 1 })

        today.shuffle()
        let shuffled = today.look
        try await wearing
        #expect(today.look == shuffled)
        // The new look wasn't logged, so it can still be.
        #expect(!today.wornToday)
    }

    @Test func aFailedWearLeavesTheLookUnworn() async {
        let today = makeToday()
        backend.failures[.logWear] = BackendError.offline
        await #expect(throws: BackendError.offline) { try await today.wear() }
        #expect(!today.wornToday)
        #expect(!today.isLogging)
    }

    @Test func shuffleFindsAnotherLook() {
        let today = makeToday()
        let before = today.look
        today.shuffle()
        #expect(today.look != before)
        #expect(hasBase(today.look))
    }

    @Test func theAccessoryToggleAddsAndRemoves() {
        let today = makeToday()
        let beanie = snapshot.item(named: "Grey ribbed beanie")
        today.toggleAccessory()
        #expect(today.includeAccessory)
        #expect(today.look[.accessory] == beanie.id)
        today.toggleAccessory()
        #expect(!today.includeAccessory)
        #expect(today.look[.accessory] == nil)
    }

    @Test func theLayerToggleFollowsTheLook() {
        let today = makeToday()
        let before = today.includeLayer
        today.toggleLayer()
        #expect(today.includeLayer == !before)
        #expect((today.look[.outerwear] != nil) == today.includeLayer)
        today.toggleLayer()
        #expect((today.look[.outerwear] != nil) == before)
    }

    @Test func swappingOptionalPiecesUpdatesTheirToggles() {
        let today = makeToday()
        today.swap(.outerwear, to: nil)
        #expect(!today.includeLayer)
        #expect(today.look[.outerwear] == nil)
        today.swap(.accessory, to: snapshot.item(named: "Grey ribbed beanie"))
        #expect(today.includeAccessory)
    }

    @Test func preferencesCarryOverButYesterdaysLookDoesNot() throws {
        let yesterday = CalendarDay.today().adding(days: -1)
        let stored: [String: Any] = [
            "day": yesterday.isoString,
            "pieces": ["top": snapshot.item(named: "Brown quarter-zip").id.uuidString],
            "worn": true,
            "rediscover": true,
            "includeLayer": true,
            "includeAccessory": true,
        ]
        try scratch.defaults.set(
            JSONSerialization.data(withJSONObject: stored),
            forKey: "guapo.today.\(testUserID.lowercasedString)"
        )

        let today = TodayModel(closet: closet, defaults: scratch.defaults, seed: 3)
        today.activate(for: testUserID)
        #expect(today.look.isEmpty)
        #expect(!today.wornToday)
        #expect(today.rediscover)
        #expect(today.includeAccessory)
    }

    @Test func resetForgetsTheStoredLook() {
        let first = makeToday()
        #expect(!first.look.isEmpty)
        first.reset()
        #expect(first.look.isEmpty)

        let relaunched = TodayModel(closet: closet, defaults: scratch.defaults, seed: 1)
        relaunched.activate(for: testUserID)
        #expect(relaunched.look.isEmpty)
    }

    @Test func theStaleTagNamesTheLongestWaitingPiece() throws {
        let today = makeToday()
        today.swap(.outerwear, to: snapshot.item(named: "Long charcoal coat"))
        let tag = try #require(today.staleTag)

        let builder = closet.lookBuilder(today: .today())
        let idle = today.look.itemIDs.compactMap(closet.item).map { ($0.category.slot, builder.idleDays($0)) }
        #expect(tag.slot == idle.max { $0.1 < $1.1 }?.0)
        #expect(tag.text.contains("not worn in") || tag.text.contains("never worn"))
    }
}
