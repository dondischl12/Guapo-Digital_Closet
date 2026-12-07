import Foundation
import GuapoCore
import Testing
@testable import Guapo

@Suite("Today")
struct TodayModelTests {
    let snapshot = SampleCloset.snapshot()
    let backend: ScriptedBackend
    let closet: ClosetStore
    let profile: FitProfileStore
    let fetcher = StubWeatherFetcher()
    let weather: WeatherService
    let scratch = ScratchDefaults()

    init() async {
        backend = ScriptedBackend(snapshot: snapshot)
        closet = ClosetStore(backend: backend, cache: nil)
        profile = FitProfileStore(backend: backend, cache: nil)
        weather = WeatherService(demo: false, fetcher: fetcher, locator: StubLocator(), defaults: scratch.defaults)
        await closet.activate(for: testUserID)
        await profile.activate(for: testUserID)
    }

    /// Signed in, with the day styled: what the screen sees after launch.
    private func makeToday(seed: UInt64 = 7) async -> TodayModel {
        let today = TodayModel(
            closet: closet,
            backend: backend,
            profile: profile,
            weather: weather,
            defaults: scratch.defaults,
            seed: seed
        )
        today.activate(for: testUserID)
        today.closetDidChange()
        await today.waitForStyling()
        return today
    }

    private func hasBase(_ look: Look) -> Bool {
        look[.fullBody] != nil || (look[.top] != nil && look[.bottom] != nil)
    }

    private func current(_ today: TodayModel) throws -> StyledLook {
        try #require(today.current)
    }

    // MARK: Styling

    @Test func theStylistStylesThreeLooksOnceTheClosetArrives() async {
        let today = await makeToday()
        #expect(backend.count(.style) == 1)
        #expect(today.phase == .ready)
        #expect(today.looks.count == 3)
        #expect(Set(today.looks.map(\.look)).count == 3)
        #expect(Set(today.looks.map(\.name)).count == 3)
        for styled in today.looks {
            #expect(styled.source == .stylist)
            #expect(hasBase(styled.look))
            #expect(styled.look.itemIDs.allSatisfy { closet.item($0)?.isAvailable == true })
            #expect(!styled.reason.isEmpty)
        }
        #expect(today.note == nil)
    }

    @Test func nothingIsStyledWhileSignedOut() async {
        let today = TodayModel(closet: closet, backend: backend, profile: profile, weather: weather, defaults: scratch.defaults)
        today.closetDidChange()
        await today.waitForStyling()
        #expect(today.looks.isEmpty)
        #expect(backend.count(.style) == 0)
    }

    @Test func theRequestCarriesTheDay() async throws {
        fetcher.set(low: 6, high: 11, rain: 70)
        let today = await makeToday()
        today.setOccasion(.date)
        await today.waitForStyling()
        let request = try #require(backend.styleRequests.last)
        #expect(request.styleContext.occasion == .date)
        #expect(request.context.formality == FormalityBounds(2...4))
        #expect(request.context.weather?.wet == true)
        #expect(request.count == 3)
        #expect(fetcher.requests.last?.query?.contains("latitude=42.36") == true, "rounded before it leaves the phone")
    }

    @Test func offlineTheLooksComeFromThePhoneAndSaySo() async {
        backend.failures[.style] = BackendError.offline
        let today = await makeToday()
        #expect(today.looks.count == 3)
        #expect(today.looks.allSatisfy { $0.source == .local })
        #expect(today.note?.contains("offline") == true)
    }

    @Test func anAnswerThatBreaksTheRulesFallsBackToThePhone() async {
        backend.styleAnswer = { _ in
            StyleResponse(outfits: [StyleResponse.Outfit(pieces: ["top": "c999"], name: "Ghost", reason: "Not real.")])
        }
        let today = await makeToday()
        #expect(today.looks.count == 3)
        #expect(today.looks.allSatisfy { $0.source == .local })
        #expect(today.note == Copy.stylistMissedNote)
    }

    @Test func describingTheDayShowsHowItWasRead() async {
        let today = await makeToday()
        today.setRequest("  cocktail  ")
        await today.waitForStyling()
        #expect(today.request == "cocktail")
        #expect(today.readAs == "Read as dressy to formal")
        today.setRequest("")
        await today.waitForStyling()
        #expect(today.request == nil)
        #expect(today.readAs == nil)
    }

    @Test func pinningBuildsEveryLookAroundThePiece() async {
        let trousers = snapshot.item(named: "Grey wide-leg trousers")
        let today = await makeToday()
        today.pin(trousers)
        await today.waitForStyling()
        #expect(!today.looks.isEmpty)
        #expect(today.looks.allSatisfy { $0.look[.bottom] == trousers.id })
        #expect(today.pinnedItem == trousers)
        today.unpin()
        await today.waitForStyling()
        #expect(today.pinned == nil)
    }

    @Test func restylingAsksAgain() async {
        let today = await makeToday()
        today.shuffle()
        await today.waitForStyling()
        #expect(backend.count(.style) == 2)
        #expect(today.selection == 0)
    }

    // MARK: Editing

    @Test func swappingKeepsTheNameAndExplainsTheNewLook() async throws {
        let today = await makeToday()
        today.selection = 1
        let before = try current(today)
        let swapIn = try #require(today.swapOptions(for: .top).first?.item)
        today.swap(.top, to: swapIn)
        let after = try current(today)
        #expect(after.look[.top] == swapIn.id)
        #expect(after.name == before.name)
        #expect(today.looks[0] != after, "only the look on screen changes")
    }

    @Test func swapOptionsAreRankedBestFirst() async {
        let today = await makeToday()
        let options = today.swapOptions(for: .bottom)
        #expect(!options.isEmpty)
        #expect(options.map(\.score) == options.map(\.score).sorted(by: >))
        #expect(!options.contains { $0.item.id == (try? current(today))?.look[.bottom] })
    }

    @Test func theLooksSurviveARelaunch() async {
        let first = await makeToday(seed: 1)
        first.selection = 2
        let relaunched = await makeToday(seed: 99)
        #expect(relaunched.looks == first.looks)
        #expect(relaunched.selection == 2)
        #expect(backend.count(.style) == 1, "today's looks aren't styled twice")
    }

    @Test func aWashedPieceIsReplacedInKindWithoutAskingAgain() async throws {
        let today = await makeToday()
        let before = try current(today).look
        let washed = try #require(before[.top] ?? before[.fullBody])
        let slot: OutfitSlot = before[.top] == nil ? .fullBody : .top

        try await closet.setStatus(.laundry, for: washed)
        today.closetDidChange()

        let after = try current(today).look
        let replacement = try #require(after[slot])
        #expect(replacement != washed)
        #expect(closet.item(replacement)?.isAvailable == true)
        #expect(after[.shoes] == before[.shoes])
        #expect(backend.count(.style) == 1)
    }

    // MARK: Wearing

    @Test func wearingSavesTheLooksDetails() async throws {
        fetcher.set(low: 6, high: 11, rain: 70)
        let today = await makeToday()
        today.setOccasion(.work)
        await today.waitForStyling()
        let look = try current(today)
        try await today.wear()
        #expect(today.wornToday)
        let meta = try #require(backend.loggedMeta.last)
        #expect(meta.occasion == .work)
        #expect(meta.name == look.name)
        #expect(meta.reason == look.reason)
        #expect(meta.generated)
        #expect(meta.weather?.wet == true)
        for id in look.look.itemIDs {
            #expect(closet.stats(for: id)?.lastWornOn == CalendarDay.today())
        }
    }

    @Test func aWornLookStaysARecord() async throws {
        let today = await makeToday()
        try await today.wear()
        let worn = try current(today).look
        let top = try #require(worn[.top] ?? worn[.fullBody])

        // Washing what you wore is expected; the record stays.
        try await closet.setStatus(.laundry, for: top)
        today.closetDidChange()
        #expect(try current(today).look == worn)
        #expect(today.wornToday)

        // Deleting a piece does take it out.
        try await closet.delete(#require(closet.item(top)))
        today.closetDidChange()
        #expect(today.looks.allSatisfy { !$0.look.itemIDs.contains(top) })
    }

    @Test func anotherLookOnScreenIsntMarkedWorn() async throws {
        let today = await makeToday()
        try await today.wear()
        today.selection = 1
        #expect(!today.wornToday)
        today.selection = 0
        #expect(today.wornToday)
    }

    @Test func restylingWhileALookSavesLeavesTheNewLooksUnworn() async throws {
        let today = await makeToday()
        backend.delays[.logWear] = .milliseconds(150)
        async let wearing: Void = today.wear()
        #expect(await eventually { backend.count(.logWear) == 1 })

        today.selection = 1
        try await wearing
        #expect(!today.wornToday)
    }

    @Test func aFailedWearLeavesTheLookUnworn() async {
        let today = await makeToday()
        backend.failures[.logWear] = BackendError.offline
        await #expect(throws: BackendError.offline) { try await today.wear() }
        #expect(!today.wornToday)
        #expect(!today.isLogging)
    }

    // MARK: Weather

    @Test func aColderTurnSuggestsALayer() async throws {
        fetcher.set(low: 19, high: 23)
        let today = await makeToday()
        // Start from a look with no layer.
        today.swap(.outerwear, to: nil)
        #expect(today.weatherNudge == nil)

        fetcher.set(low: 4, high: 9, rain: 80)
        await weather.refresh(force: true)
        let layer = try #require(today.weatherNudge)
        #expect(layer.category == .outerwear)

        today.applyWeatherNudge()
        #expect(try current(today).look[.outerwear] == layer.id)
        #expect(today.weatherNudge == nil)
    }

    @Test func aDismissedNudgeStaysDismissed() async {
        fetcher.set(low: 19, high: 23)
        let today = await makeToday()
        today.swap(.outerwear, to: nil)
        fetcher.set(low: 4, high: 9, rain: 80)
        await weather.refresh(force: true)
        #expect(today.weatherNudge != nil)
        today.dismissWeatherNudge()
        #expect(today.weatherNudge == nil)
    }

    // MARK: Days

    @Test func yesterdaysLooksAreGoneButRediscoverCarriesOver() throws {
        let yesterday = CalendarDay.today().adding(days: -1)
        let stored: [String: Any] = [
            "day": yesterday.isoString,
            "looks": [],
            "selection": 0,
            "occasion": "date",
            "comfort": true,
            "rediscover": true,
            "nudgeDismissed": false,
        ]
        try scratch.defaults.set(
            JSONSerialization.data(withJSONObject: stored),
            forKey: "guapo.today.v1.\(testUserID.lowercasedString)"
        )

        let today = TodayModel(closet: closet, backend: backend, profile: profile, weather: weather, defaults: scratch.defaults)
        today.activate(for: testUserID)
        #expect(today.looks.isEmpty)
        #expect(today.rediscover)
        #expect(today.occasion == .everyday)
        #expect(!today.comfort)
    }

    @Test func resetForgetsTheStoredLooks() async {
        let first = await makeToday()
        #expect(!first.looks.isEmpty)
        first.reset()
        #expect(first.looks.isEmpty)

        let relaunched = TodayModel(closet: closet, backend: backend, profile: profile, weather: weather, defaults: scratch.defaults)
        relaunched.activate(for: testUserID)
        #expect(relaunched.looks.isEmpty)
    }

    @Test func anInspoMatchGoesFirst() async throws {
        let today = await makeToday()
        let match = try #require(today.looks.last)
        let adopted = StyledLook(look: match.look, name: "From the photo", reason: "Close match.", source: .stylist, score: 0.5)
        today.adopt(adopted)
        #expect(today.selection == 0)
        #expect(today.current == adopted)
        #expect(today.looks.count(where: { $0.look == match.look }) == 1)
    }

    @Test func theStaleTagNamesTheLongestWaitingPiece() async throws {
        let today = await makeToday()
        today.swap(.outerwear, to: snapshot.item(named: "Long charcoal coat"))
        let tag = try #require(today.staleTag)

        let builder = closet.lookBuilder(today: .today())
        let idle = try current(today).look.itemIDs.compactMap(closet.item).map { ($0.category.slot, builder.idleDays($0)) }
        #expect(tag.slot == idle.max { $0.1 < $1.1 }?.0)
        #expect(tag.text.contains("not worn in") || tag.text.contains("never worn"))
    }
}
