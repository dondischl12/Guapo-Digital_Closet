import CoreGraphics
import Foundation
import GuapoCore
import Testing
@testable import Guapo

// MARK: - Fit check

@Suite("Mirror check")
struct FitCheckModelTests {
    let snapshot = SampleCloset.snapshot()
    let backend: ScriptedBackend
    let closet: ClosetStore
    let profile: FitProfileStore
    let weather: WeatherService
    let scratch = ScratchDefaults()
    let today: TodayModel

    init() async {
        backend = ScriptedBackend(snapshot: snapshot)
        closet = ClosetStore(backend: backend, cache: nil)
        profile = FitProfileStore(backend: backend, cache: nil)
        weather = WeatherService(demo: true, defaults: scratch.defaults)
        today = TodayModel(closet: closet, backend: backend, profile: profile, weather: weather, defaults: scratch.defaults, seed: 4)
        await closet.activate(for: testUserID)
        await profile.activate(for: testUserID)
        today.activate(for: testUserID)
        today.closetDidChange()
        await today.waitForStyling()
    }

    private func model() -> FitCheckModel {
        FitCheckModel(backend: backend, closet: closet, profile: profile, today: today)
    }

    private func withPhoto(_ model: FitCheckModel, size: CGSize = CGSize(width: 600, height: 1000)) async throws {
        let jpeg = samplePhotoJPEG(size: size)
        model.usePhoto { jpeg }
        try #require(await eventually { model.stage == .details })
    }

    @Test func startsFromTodaysLookAndOccasion() {
        let checker = model()
        #expect(checker.selected == today.current?.look.itemIDs)
        #expect(checker.occasion == today.occasion)
        #expect(checker.stage == .capture)
    }

    @Test func thePhotoIsShrunkForTheModel() async throws {
        let checker = model()
        try await withPhoto(checker, size: CGSize(width: 1800, height: 3200))
        let photo = try #require(checker.photo)
        #expect(max(photo.image.width, photo.image.height) <= ModelPhoto.maxPixelSize)
        #expect(photo.jpeg.starts(with: [0xFF, 0xD8]))
    }

    @Test func aCheckShowsTheResultAndKeepsOnlyTheWords() async throws {
        let checker = model()
        try await withPhoto(checker)
        checker.check()
        try #require(await eventually { if case .result = checker.stage { true } else { false } })
        guard case let .result(result) = checker.stage else { return }
        #expect(!result.points.isEmpty)
        #expect(result.points.map(\.number) == Array(1...result.points.count))
        #expect(result.itemIDs == checker.selected)
        #expect(await eventually { backend.savedFitChecks.count == 1 })
        let request = try #require(backend.fitCheckRequests.last)
        #expect(request.pieces.count == checker.selected.count)
        #expect(request.occasion == today.occasion)
    }

    @Test func aRefusedPhotoSaysWhy() async throws {
        backend.failures[.fitCheck] = BackendError.edgeFunction(
            status: 422,
            code: "not_an_outfit",
            message: "That photo doesn't show an outfit to check. Try a full-length mirror photo."
        )
        let checker = model()
        try await withPhoto(checker)
        checker.check()
        try #require(await eventually { if case .failed = checker.stage { true } else { false } })
        guard case let .failed(error) = checker.stage else { return }
        #expect(error.message.contains("full-length mirror photo"))
        #expect(backend.savedFitChecks.isEmpty)
    }

    @Test func atMostEightPiecesCanBeNamed() throws {
        let checker = model()
        for item in closet.items where !checker.isSelected(item) {
            checker.toggle(item)
        }
        #expect(checker.selected.count == FitCheckRequest.maxPieces)
        let first = try #require(checker.selectedItems.first)
        checker.toggle(first)
        #expect(!checker.isSelected(first))
        #expect(checker.selected.count == FitCheckRequest.maxPieces - 1)
    }

    @Test func notesSaveToTheirPieceOrTheProfile() async throws {
        let checker = model()
        let coat = snapshot.item(named: "Long charcoal coat")
        try await checker.save(FitNoteSuggestion(itemID: coat.id, note: "Sleeves hit the knuckle"))
        #expect(closet.item(coat.id)?.fitNotes?.hasSuffix("Sleeves hit the knuckle") == true)

        try await checker.save(FitNoteSuggestion(itemID: nil, note: "Wide shoulders"))
        #expect(profile.profile.notes.contains("Wide shoulders"))
        #expect(checker.savedNotes.count == 2)
    }

    @Test(arguments: [
        (nil, "Runs short", "Runs short"),
        ("Size up", "Runs short", "Size up; Runs short"),
        ("Size up.", "Runs short", "Size up. Runs short"),
        ("runs short on me", "Runs short", "runs short on me"),
    ])
    func notesAppendWithoutRepeating(existing: String?, note: String, expected: String) {
        #expect(FitCheckModel.appending(note, to: existing) == expected)
    }
}

// MARK: - Inspo

@Suite("Inspo match")
struct InspoModelTests {
    @Test func aPhotoBecomesTheClosestLook() async throws {
        let scratch = ScratchDefaults()
        let backend = ScriptedBackend()
        let closet = ClosetStore(backend: backend, cache: nil)
        let profile = FitProfileStore(backend: backend, cache: nil)
        let weather = WeatherService(demo: true, defaults: scratch.defaults)
        let today = TodayModel(closet: closet, backend: backend, profile: profile, weather: weather, defaults: scratch.defaults)
        await closet.activate(for: testUserID)
        today.activate(for: testUserID)

        let inspo = InspoModel(backend: backend, today: today, profile: profile)
        let jpeg = samplePhotoJPEG()
        inspo.match { jpeg }
        try #require(await eventually { if case .matched = inspo.stage { true } else { false } })
        guard case let .matched(match) = inspo.stage else { return }
        #expect(match.look != nil)
        let request = try #require(backend.styleRequests.last)
        #expect(request.mode == .inspo)
        #expect(request.image != nil)
        #expect(request.count == 1)
        #expect(inspo.photo != nil)
    }

    @Test func offlineItSaysSo() async throws {
        let scratch = ScratchDefaults()
        let backend = ScriptedBackend()
        backend.failures[.style] = BackendError.offline
        let closet = ClosetStore(backend: backend, cache: nil)
        let profile = FitProfileStore(backend: backend, cache: nil)
        let weather = WeatherService(demo: true, defaults: scratch.defaults)
        let today = TodayModel(closet: closet, backend: backend, profile: profile, weather: weather, defaults: scratch.defaults)
        await closet.activate(for: testUserID)

        let inspo = InspoModel(backend: backend, today: today, profile: profile)
        let jpeg = samplePhotoJPEG()
        inspo.match { jpeg }
        try #require(await eventually { if case .failed = inspo.stage { true } else { false } })
        guard case let .failed(error) = inspo.stage else { return }
        #expect(error.message.contains("offline"))
    }
}

// MARK: - Weather

@Suite("Weather service")
struct WeatherServiceTests {
    let scratch = ScratchDefaults()
    let fetcher = StubWeatherFetcher()

    @Test func fetchesOnceAndReusesAFreshForecast() async {
        let weather = WeatherService(demo: false, fetcher: fetcher, locator: StubLocator(), defaults: scratch.defaults)
        await weather.refresh()
        await weather.refresh()
        #expect(fetcher.requests.count == 1)
        #expect(weather.status == .ready)
        #expect(weather.brief != nil)
    }

    @Test func locationOffAsksForACity() async {
        let weather = WeatherService(
            demo: false,
            fetcher: fetcher,
            locator: StubLocator(error: LocationError.denied),
            defaults: scratch.defaults
        )
        await weather.refresh()
        #expect(weather.status == .needsPlace)
        #expect(weather.brief == nil)

        let boston = OpenMeteo.Place(name: "Boston", region: "Massachusetts", country: "United States", latitude: 42.36, longitude: -71.06)
        await weather.choose(boston)
        #expect(weather.status == .ready)
        #expect(weather.placeName == "Boston")

        // The city and its forecast survive a relaunch.
        let relaunched = WeatherService(demo: false, fetcher: fetcher, locator: StubLocator(), defaults: scratch.defaults)
        #expect(relaunched.placeName == "Boston")
        #expect(relaunched.brief != nil)
    }

    @Test func demoModeNeverTouchesTheNetwork() async {
        let weather = WeatherService(
            demo: true,
            fetcher: fetcher,
            locator: StubLocator(error: LocationError.denied),
            defaults: scratch.defaults
        )
        await weather.refresh()
        #expect(fetcher.requests.isEmpty)
        #expect(weather.status == .ready)
        #expect(weather.brief?.needsLayer == true)
    }

    @Test func resetForgetsThePlace() async {
        let weather = WeatherService(demo: false, fetcher: fetcher, locator: StubLocator(), defaults: scratch.defaults)
        await weather.choose(OpenMeteo.Place(name: "Lisbon", region: nil, country: "Portugal", latitude: 38.72, longitude: -9.14))
        weather.reset()
        #expect(weather.placeName == nil)
        #expect(weather.forecast == nil)
        let relaunched = WeatherService(demo: false, fetcher: fetcher, locator: StubLocator(), defaults: scratch.defaults)
        #expect(relaunched.placeName == nil)
    }
}

// MARK: - Copy

@Suite("Stylist copy")
struct StylistCopyTests {
    @Test func titlesItalicizeTheLastWord() {
        let title = Copy.titleParts("The quiet layer")
        #expect(title.lead == "The quiet ")
        #expect(title.emphasis == "layer")
        let single = Copy.titleParts("Monochrome")
        #expect(single.lead.isEmpty)
        #expect(single.emphasis == "Monochrome")
    }

    @Test func readAsNamesTheRangeAndVibes() {
        #expect(Copy.readAs(StyleResponse.ReadAs(formality: FormalityBounds(3...4), vibes: [.minimal, .classic]))
            == "Read as smart casual to dressy · minimal, classic")
        #expect(Copy.readAs(StyleResponse.ReadAs(formality: FormalityBounds(5...5), vibes: [])) == "Read as formal")
        #expect(Copy.readAs(StyleResponse.ReadAs(formality: nil, vibes: [])) == nil)
    }

    @Test func fallbackNotesNameTheReason() {
        #expect(Copy.fallbackNote(for: BackendError.offline).contains("offline"))
        #expect(Copy.fallbackNote(for: BackendError.rateLimited(retryAfterSeconds: 30)).contains("breather"))
        #expect(Copy.fallbackNote(for: BackendError.server("boom")).contains("didn't answer"))
    }
}
