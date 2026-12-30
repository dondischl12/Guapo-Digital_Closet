import Foundation
import Testing
@testable import GuapoCore

// MARK: - Fixtures

func piece(
    _ name: String,
    _ category: GarmentCategory,
    sub: String? = nil,
    colors: [GarmentColor] = [.black],
    formality: Int? = 2,
    warmth: Int? = 3,
    fit: GarmentFit? = .regular,
    vibes: [Vibe] = [],
    fabric: String? = nil,
    fitNotes: String? = nil,
    status: ItemStatus = .available,
    seasons: [Season] = []
) -> Item {
    let id = UUID()
    return Item(
        id: id,
        createdAt: testToday.adding(days: -200).startDate(in: boston),
        imagePath: "owner/items/\(id.lowercasedString)/original.jpg",
        cutoutPath: "owner/items/\(id.lowercasedString)/cutout.png",
        name: name,
        category: category,
        subcategory: sub,
        colors: colors,
        formality: formality,
        seasons: seasons,
        warmth: warmth,
        fit: fit,
        vibes: vibes,
        fabric: fabric,
        fitNotes: fitNotes,
        status: status
    )
}

func weather(low: Double, high: Double, wet: Bool = false, windy: Bool = false) -> WeatherBrief {
    WeatherBrief(lowC: low, highC: high, wet: wet, windy: windy, wetFrom: nil, summary: "\(Int(low))–\(Int(high))°")
}

func pool(
    _ items: [Item],
    worn: [UUID: Int] = [:],
    context: StyleContext = StyleContext(),
    profile: FitProfile = .empty
) -> CandidatePool {
    var stats: [UUID: WearStats] = [:]
    for item in items {
        stats[item.id] = WearStats(
            itemID: item.id,
            wearCount: worn[item.id] == nil ? 0 : 1,
            lastWornOn: worn[item.id].map { testToday.adding(days: -$0) }
        )
    }
    return CandidatePool(items: items, stats: stats, today: testToday, context: context, profile: profile, calendar: boston)
}

/// A small closet that can make several distinct looks.
struct Closet {
    let tee = piece(
        "White tee",
        .top,
        sub: "T-shirt",
        colors: [.white],
        formality: 1,
        warmth: 2,
        vibes: [.minimal],
        fabric: "cotton jersey"
    )
    let oxford = piece(
        "Blue oxford",
        .top,
        sub: "Oxford shirt",
        colors: [.lightBlue],
        formality: 3,
        vibes: [.prep, .classic],
        fabric: "cotton oxford"
    )
    let knit = piece(
        "Grey crewneck",
        .top,
        sub: "Crewneck",
        colors: [.grey],
        formality: 2,
        warmth: 4,
        vibes: [.minimal],
        fabric: "merino wool"
    )
    let jeans = piece("Indigo jeans", .bottom, sub: "Straight jeans", colors: [.indigo], formality: 2, vibes: [.classic], fabric: "denim")
    let chinos = piece("Khaki chinos", .bottom, sub: "Chinos", colors: [.khaki], formality: 3, vibes: [.prep], fabric: "cotton twill")
    let wide = piece(
        "Black wide trousers",
        .bottom,
        sub: "Wide-leg trousers",
        colors: [.black],
        formality: 3,
        fit: .relaxed,
        vibes: [.minimal],
        fabric: "wool"
    )
    let sneakers = piece(
        "White sneakers",
        .shoes,
        sub: "Sneakers",
        colors: [.white],
        formality: 2,
        vibes: [.minimal, .streetwear],
        fabric: "leather"
    )
    let loafers = piece(
        "Brown loafers",
        .shoes,
        sub: "Loafers",
        colors: [.brown],
        formality: 4,
        vibes: [.classic, .oldMoney],
        fabric: "leather"
    )
    let coat = piece(
        "Camel coat",
        .outerwear,
        sub: "Overcoat",
        colors: [.camel],
        formality: 4,
        warmth: 4,
        vibes: [.classic],
        fabric: "wool"
    )
    let shell = piece(
        "Navy rain shell",
        .outerwear,
        sub: "Rain jacket",
        colors: [.navy],
        formality: 2,
        warmth: 2,
        vibes: [.outdoor],
        fabric: "nylon shell"
    )

    var all: [Item] { [tee, oxford, knit, jeans, chinos, wide, sneakers, loafers, coat, shell] }
}

// MARK: - Occasion and dress code

@Suite("Dress code and context")
struct DressCodeTests {
    @Test(arguments: [
        ("Cocktail attire", 4...5),
        ("business casual office", 3...4),
        ("smart casual dinner", 2...4),
        ("BLACK TIE gala", 5...5),
        ("something casual", 1...3),
        ("a semi-formal wedding", 4...5),
    ])
    func recognizesDressCodes(text: String, bounds: ClosedRange<Int>) {
        #expect(DressCode.formality(for: text) == bounds)
    }

    @Test(arguments: ["informal", "nothing too dressy", "not formal at all", "old money but not try-hard", ""])
    func ignoresLookalikesAndNegations(text: String) {
        #expect(DressCode.formality(for: text) == nil)
    }

    @Test func dressCodeOverridesTheOccasionRange() {
        #expect(StyleContext(occasion: .everyday, request: "cocktail").formality == 4...5)
        #expect(StyleContext(occasion: .interview).formality == 3...5)
    }

    @Test func requestIsTrimmedAndCapped() {
        #expect(StyleContext(request: "   ").request == nil)
        #expect(StyleContext(request: String(repeating: "a", count: 250)).request?.count == StyleContext.maxRequestLength)
        // The style function's limit counts UTF-16 units; "👍🏽" is four.
        let emoji = StyleContext(request: String(repeating: "👍🏽", count: 100)).request
        #expect(emoji == String(repeating: "👍🏽", count: StyleContext.maxRequestLength / 4))
    }

    @Test func gymImpliesComfortAndNamedVibesAreFavored() {
        #expect(StyleContext(occasion: .gym).wantsComfort)
        #expect(!StyleContext(occasion: .date).wantsComfort)
        let vibes = StyleContext(occasion: .everyday, request: "old money but relaxed, prepared for rain").favoredVibes
        #expect(vibes == [.oldMoney])
    }
}

// MARK: - Weather

@Suite("Weather")
struct WeatherTests {
    private func hour(_ clock: Int, feels: Double, rain: Int = 0, code: Int = 0, wind: Double = 5) -> HourlyForecast {
        HourlyForecast(
            time: testToday.startDate(in: boston).addingTimeInterval(Double(clock) * 3600),
            temperatureC: feels + 1,
            apparentC: feels,
            precipitationProbability: rain,
            weatherCode: code,
            windKph: wind
        )
    }

    @Test func briefSummarizesFeelsLikeRangeAndWhenRainStarts() throws {
        // Feels like 6° at 8 am warming to 11°, rain likely from 3 pm.
        let hours = (8...22).map { clock in
            hour(clock, feels: clock < 15 ? 6 + Double(clock - 8) * 0.7 : 11, rain: clock >= 15 ? 70 : 10)
        }
        let brief = try #require(WeatherBrief(hours: hours, calendar: boston))
        #expect(brief.summary == "6–11° · rain likely from 3 pm")
        #expect(brief.wet && !brief.windy)
        #expect(brief.needsLayer)
        #expect(brief.layerWarmth == 3...4)
    }

    @Test func aSteadyDayShowsOneTemperature() throws {
        // 10.6° and 11.4° both round to 11: "11–11°" would read as a typo.
        let brief = try #require(WeatherBrief(hours: [hour(16, feels: 10.6), hour(17, feels: 11.4)], calendar: boston))
        #expect(brief.summary == "11°")
        #expect(brief.rangeLabel == "11°")
        #expect(WeatherBrief(hours: [hour(9, feels: 6), hour(15, feels: 11)], calendar: boston)?.rangeLabel == "6–11°")
    }

    @Test func snowAndWindAreNamed() throws {
        let brief = try #require(WeatherBrief(hours: [hour(9, feels: -3, code: 73, wind: 35)], calendar: boston))
        #expect(brief.summary == "-3° · snow likely · windy")
        #expect(brief.layerWarmth == 4...5)
    }

    @Test func wakingHoursStartNowAndStopAtTen() {
        let forecast = DayForecast(place: nil, hours: (0..<24).map { hour($0, feels: 10) }, fetchedAt: .now)
        let now = testToday.startDate(in: boston).addingTimeInterval(13.5 * 3600)
        let hours = forecast.wakingHours(on: testToday, now: now, calendar: boston).map { boston.component(.hour, from: $0.time) }
        #expect(hours == Array(13...22))
        let late = testToday.startDate(in: boston).addingTimeInterval(23.5 * 3600)
        #expect(forecast.wakingHours(on: testToday, now: late, calendar: boston).count == 24, "falls back to the whole day")
    }

    @Test func aTurnInTheWeatherIsCalledOut() {
        let morning = weather(low: 16, high: 20)
        #expect(weather(low: 11, high: 18).calls(forChangeFrom: morning))
        #expect(weather(low: 16, high: 20, wet: true).calls(forChangeFrom: morning))
        #expect(!weather(low: 15, high: 21).calls(forChangeFrom: morning))
    }

    @Test func openMeteoURLRoundsCoordinates() throws {
        let url = OpenMeteo.forecastURL(latitude: 42.360_123, longitude: -71.058_987)
        let items = try #require(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems)
        #expect(items.first { $0.name == "latitude" }?.value == "42.36")
        #expect(items.first { $0.name == "longitude" }?.value == "-71.06")
        #expect(OpenMeteo.searchURL(for: " b ") == nil)
    }

    @Test func openMeteoSearchEncodesPlus() throws {
        // A bare "+" in a query reads as a space, so "1+1" would arrive as "1 1".
        let url = try #require(OpenMeteo.searchURL(for: " 1+1 "))
        #expect(url.absoluteString
            == "https://geocoding-api.open-meteo.com/v1/search?name=1%2B1&count=6&language=en&format=json")
        let items = try #require(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems)
        #expect(items.first { $0.name == "name" }?.value == "1+1")
        // Everything else is encoded as before.
        let other = try #require(OpenMeteo.searchURL(for: "São Paulo & co=1, SP"))
        #expect(other.absoluteString.contains("?name=S%C3%A3o%20Paulo%20%26%20co%3D1,%20SP&count=6"))
    }

    @Test func decodesAForecastSkippingMissingReadings() throws {
        let json = #"""
        {"hourly": {
          "time": [1796648400, 1796652000, 1796655600],
          "temperature_2m": [4.2, null, 6.0],
          "apparent_temperature": [1.5, 2.0, null],
          "precipitation_probability": [10, 20, null],
          "weather_code": [3, 61, 63],
          "wind_speed_10m": [12.0, 14.0, 31.0]
        }}
        """#
        let forecast = try OpenMeteo.decodeForecast(Data(json.utf8), place: "Boston")
        #expect(forecast.hours.count == 2)
        #expect(forecast.hours[0].apparentC == 1.5)
        #expect(forecast.hours[1].apparentC == 6.0, "falls back to the air temperature")
        #expect(forecast.hours[1].precipitationProbability == 0)
        #expect(forecast.place == "Boston")
    }

    @Test func decodesPlaces() throws {
        let json = #"""
        {"results": [{"name": "Boston", "latitude": 42.36, "longitude": -71.06,
                      "country": "United States", "admin1": "Massachusetts"}]}
        """#
        let places = try OpenMeteo.decodePlaces(Data(json.utf8))
        #expect(places.map(\.label) == ["Boston, Massachusetts"])
        #expect(try OpenMeteo.decodePlaces(Data("{}".utf8)).isEmpty)
    }
}

// MARK: - Fit notes

@Suite("Fit notes")
struct FitNotesTests {
    @Test func longTorsoMarksDownTopsThatRunShort() {
        let preferences = FitPreferences(profile: FitProfile(heightCm: 188, notes: ["Long torso"]))
        let cropped = piece("Boxy tee", .top, fit: .cropped)
        let ridesUp = piece("Knit", .top, fitNotes: "Rides up when I reach")
        let fine = piece("Oxford", .top)
        #expect(preferences.fit(of: cropped).factor == 0.45)
        #expect(preferences.fit(of: cropped).reason == "Runs short with a long torso")
        #expect(preferences.fit(of: ridesUp).factor == 0.45)
        #expect(preferences.fit(of: fine).factor == 1)
    }

    @Test func notesCanRuleAPieceOut() {
        #expect(FitRules.isRuledOut(piece("Old suit", .fullBody, fitNotes: "Too small since last year")))
        #expect(!FitRules.isRuledOut(piece("Suit", .fullBody, fitNotes: "Size up next time")))
    }
}

// MARK: - Candidate pool

@Suite("Candidate pool")
struct CandidatePoolTests {
    @Test func dropsLaundryAndRuledOutPiecesButKeepsThePinnedOne() {
        let closet = Closet()
        let dirty = piece("Dirty tee", .top, status: .laundry)
        let tight = piece("Tight jeans", .bottom, fitNotes: "Doesn't fit anymore")
        let pinnedDirty = piece("Favourite shirt", .top, status: .laundry)
        let built = pool(
            closet.all + [dirty, tight, pinnedDirty],
            context: StyleContext(pinned: pinnedDirty.id)
        )
        let ids = Set(built.allCandidates.map(\.id))
        #expect(!ids.contains(dirty.id))
        #expect(!ids.contains(tight.id))
        #expect(ids.contains(pinnedDirty.id), "you asked for it")
    }

    @Test func hotDayDropsCoatsAndHeavyKnits() {
        let closet = Closet()
        let sandals = piece("Sandals", .shoes, sub: "Sandals", formality: 1)
        let built = pool(closet.all + [sandals], context: StyleContext(weather: weather(low: 24, high: 31)))
        let ids = Set(built.allCandidates.map(\.id))
        #expect(built.candidates(for: .outerwear).isEmpty)
        #expect(!ids.contains(closet.knit.id))
        #expect(ids.contains(sandals.id))
        #expect(built.relaxed.isEmpty)
    }

    @Test func coldWetDayDropsSandalsAndShorts() {
        let closet = Closet()
        let sandals = piece("Sandals", .shoes, sub: "Sandals", formality: 1)
        let shorts = piece("Shorts", .bottom, sub: "Shorts", formality: 1)
        let built = pool(closet.all + [sandals, shorts], context: StyleContext(weather: weather(low: 4, high: 9, wet: true)))
        let ids = Set(built.allCandidates.map(\.id))
        #expect(!ids.contains(sandals.id))
        #expect(!ids.contains(shorts.id))
        #expect(ids.contains(closet.coat.id))
    }

    @Test func interviewKeepsBasesInRangeAndShoesWithinAStep() {
        let closet = Closet()
        let built = pool(closet.all, context: StyleContext(occasion: .interview))
        let ids = Set(built.allCandidates.map(\.id))
        #expect(!ids.contains(closet.tee.id), "formality 1 top")
        #expect(!ids.contains(closet.jeans.id), "formality 2 bottom")
        #expect(ids.contains(closet.oxford.id))
        #expect(ids.contains(closet.sneakers.id), "shoes may sit one step below")
    }

    @Test func relaxesWeatherBeforeGivingUp() {
        let sweater = piece("Chunky sweater", .top, warmth: 5)
        let jeans = piece("Jeans", .bottom)
        let built = pool([sweater, jeans], context: StyleContext(weather: weather(low: 25, high: 32)))
        #expect(built.relaxed == [.weather])
        #expect(built.canMakeLook)
    }

    @Test func noForecastFallsBackToSeasonTags() {
        let summerOnly = piece("Linen shirt", .top, seasons: [.summer])
        let anySeason = piece("Tee", .top)
        let built = pool([summerOnly, anySeason, piece("Jeans", .bottom)])
        #expect(built.candidates(for: .top).map(\.id) == [anySeason.id], "December is winter")
    }

    @Test func longestWaitingComesFirst() {
        let closet = Closet()
        let built = pool(
            [closet.tee, closet.oxford, closet.knit, closet.jeans],
            worn: [closet.tee.id: 2, closet.oxford.id: 60, closet.knit.id: 10]
        )
        #expect(built.candidates(for: .top).map(\.id) == [closet.oxford.id, closet.tee.id])
        #expect(built.candidates(for: .layer).map(\.id) == [closet.knit.id], "the crewneck goes over a top")
        #expect(built.hasStalePieces)
    }
}

// MARK: - Rubric

@Suite("Outfit rubric")
struct OutfitRubricTests {
    let rubric = OutfitRubric(context: StyleContext(), preferences: FitPreferences(), idleDays: [:])

    @Test func wideLegsWantACroppedTopNotASlimOne() {
        let wide = piece("Wide trousers", .bottom, sub: "Wide-leg trousers")
        let cropped = piece("Boxy tee", .top, fit: .cropped)
        let slim = piece("Fitted tee", .top, fit: .slim)
        #expect(rubric.silhouette([.top: cropped, .bottom: wide]) > rubric.silhouette([.top: slim, .bottom: wide]))
        let oversized = piece("Big hoodie", .top, fit: .oversized)
        let skinny = piece("Skinny jeans", .bottom, fit: .slim)
        #expect(rubric.silhouette([.top: oversized, .bottom: skinny]) < 0.5)
    }

    @Test func oneAccentOnANeutralBaseBeatsThreeAccents() {
        let calm: [OutfitSlot: Item] = [
            .top: piece("Rust knit", .top, colors: [.rust]),
            .bottom: piece("Black trousers", .bottom, colors: [.black]),
            .shoes: piece("White sneakers", .shoes, colors: [.white]),
        ]
        let loud: [OutfitSlot: Item] = [
            .top: piece("Red tee", .top, colors: [.red]),
            .bottom: piece("Blue trousers", .bottom, colors: [.blue]),
            .shoes: piece("Yellow sneakers", .shoes, colors: [.yellow]),
        ]
        #expect(rubric.color(calm) > rubric.color(loud))
    }

    @Test func formalityStaysWithinAStep() {
        let rubric = OutfitRubric(context: StyleContext(occasion: .work), preferences: FitPreferences(), idleDays: [:])
        let close: [OutfitSlot: Item] = [
            .top: piece("Oxford", .top, formality: 3),
            .bottom: piece("Chinos", .bottom, formality: 3),
            .shoes: piece("Loafers", .shoes, formality: 4),
        ]
        let clash: [OutfitSlot: Item] = [
            .top: piece("Gym tank", .top, formality: 1),
            .bottom: piece("Suit trousers", .bottom, formality: 5),
            .shoes: piece("Slides", .shoes, formality: 1),
        ]
        #expect(rubric.formality(close) > 0.9)
        #expect(rubric.formality(clash) < 0.3)
    }

    @Test func sharedVibesCohere() {
        let together: [OutfitSlot: Item] = [
            .top: piece("Oxford", .top, vibes: [.prep]),
            .shoes: piece("Loafers", .shoes, vibes: [.prep, .oldMoney]),
        ]
        let apart: [OutfitSlot: Item] = [
            .top: piece("Oxford", .top, vibes: [.prep]),
            .shoes: piece("Combat boots", .shoes, vibes: [.grunge]),
        ]
        #expect(rubric.cohesion(together) == 1)
        #expect(rubric.cohesion(apart) < 0.5)
    }

    @Test func mixedSurfacesBeatOneSurfaceHeadToToe() {
        let mixed: [OutfitSlot: Item] = [
            .top: piece("Knit", .top, fabric: "merino wool"),
            .bottom: piece("Jeans", .bottom, fabric: "denim"),
        ]
        let canadianTuxedo: [OutfitSlot: Item] = [
            .top: piece("Denim shirt", .top, fabric: "denim"),
            .bottom: piece("Jeans", .bottom, fabric: "denim"),
        ]
        #expect(rubric.texture(mixed) > rubric.texture(canadianTuxedo))
    }

    @Test func rainAndColdShapeTheContextScore() {
        let cold = OutfitRubric(
            context: StyleContext(weather: weather(low: 5, high: 9, wet: true)),
            preferences: FitPreferences(),
            idleDays: [:]
        )
        let tee = piece("Tee", .top, warmth: 2)
        let jeans = piece("Jeans", .bottom)
        let coat = piece("Wool coat", .outerwear, warmth: 4, fabric: "wool")
        let suede = piece("Suede boots", .shoes, fabric: "suede")
        let leather = piece("Leather boots", .shoes, fabric: "leather")
        let sweater = piece("Sweater", .top, sub: "sweater", warmth: 3)
        let layered = cold.contextFit([.layer: sweater, .top: tee, .bottom: jeans, .outerwear: coat, .shoes: leather])
        let teeUnderCoat = cold.contextFit([.top: tee, .bottom: jeans, .outerwear: coat, .shoes: leather])
        let bare = cold.contextFit([.top: tee, .bottom: jeans, .shoes: leather])
        let thirsty = cold.contextFit([.layer: sweater, .top: tee, .bottom: jeans, .outerwear: coat, .shoes: suede])
        #expect(layered == 1)
        #expect(teeUnderCoat < layered, "a cold day wants a sweater under the coat too")
        #expect(bare < 0.5)
        #expect(thirsty < layered)
    }

    @Test func comfortModeMarksDownDressShoes() {
        let comfy = OutfitRubric(context: StyleContext(comfort: true), preferences: FitPreferences(), idleDays: [:])
        let loafers = piece("Loafers", .shoes, sub: "Loafers", formality: 4)
        let sneakers = piece("Sneakers", .shoes, sub: "Sneakers", formality: 2)
        #expect(comfy.contextFit([.shoes: loafers]) < comfy.contextFit([.shoes: sneakers]))
    }

    @Test func freshnessRewardsOneRediscoveredPiece() {
        let a = piece("A", .top)
        let b = piece("B", .bottom)
        let fresh = OutfitRubric(context: StyleContext(), preferences: FitPreferences(), idleDays: [a.id: 90, b.id: 0])
        #expect(fresh.freshness([.top: a, .bottom: b]) == 0.75)
    }
}

// MARK: - Local stylist

@Suite("Local stylist")
struct LocalStylistTests {
    @Test func looksAreValidDistinctAndRepeatable() {
        let closet = Closet()
        let stylist = LocalStylist(pool: pool(closet.all, context: StyleContext(weather: weather(low: 8, high: 13))))
        var first = SeededGenerator(seed: 7)
        var second = SeededGenerator(seed: 7)
        let looks = stylist.looks(count: 3, using: &first)
        #expect(looks.count == 3)
        #expect(Set(looks.map(\.look)).count == 3)
        for look in looks {
            #expect(stylist.problems(with: look.look.pieces).isEmpty)
            #expect(look.look[.outerwear] != closet.coat.id, "8° should not force a heavy overcoat")
        }
        #expect(looks.map(\.score) == looks.map(\.score).sorted(by: >))
        #expect(stylist.looks(count: 3, using: &second).map(\.look) == looks.map(\.look))
    }

    @Test func everyLookHasThePinnedPiece() {
        let closet = Closet()
        let stylist = LocalStylist(pool: pool(closet.all, context: StyleContext(pinned: closet.chinos.id)))
        var generator = SeededGenerator(seed: 1)
        let looks = stylist.looks(count: 3, using: &generator)
        #expect(!looks.isEmpty)
        #expect(looks.allSatisfy { $0.look[.bottom] == closet.chinos.id })
    }

    @Test func rediscoverPutsAWaitingPieceInEveryLook() {
        let closet = Closet()
        var worn: [UUID: Int] = [:]
        for item in closet.all { worn[item.id] = 3 }
        worn[closet.wide.id] = 80
        let stylist = LocalStylist(pool: pool(closet.all, worn: worn, context: StyleContext(rediscover: true)))
        var generator = SeededGenerator(seed: 3)
        let looks = stylist.looks(count: 3, using: &generator)
        #expect(!looks.isEmpty)
        #expect(looks.allSatisfy { $0.look[.bottom] == closet.wide.id })
    }

    @Test func problemsNameWhatsWrong() {
        let closet = Closet()
        let stylist = LocalStylist(pool: pool(closet.all, context: StyleContext(pinned: closet.oxford.id)))
        #expect(stylist.problems(with: [.top: closet.jeans.id, .bottom: closet.chinos.id, .shoes: closet.sneakers.id])
            .contains(.wrongSlot(.top)))
        #expect(stylist.problems(with: [.top: closet.oxford.id, .shoes: closet.sneakers.id]).contains(.noBase))
        #expect(stylist.problems(with: [.top: closet.tee.id, .bottom: closet.jeans.id, .shoes: closet.sneakers.id]) == [.missingPinned])
        #expect(stylist.problems(with: [.top: closet.oxford.id, .bottom: closet.jeans.id]) == [.noShoes])
        #expect(stylist.problems(with: [.top: UUID(), .bottom: closet.jeans.id, .shoes: closet.sneakers.id]).contains(.unknownPiece))
    }

    @Test func swapsAreRankedAndExplained() throws {
        let closet = Closet()
        var worn: [UUID: Int] = [:]
        for item in closet.all { worn[item.id] = 2 }
        worn[closet.chinos.id] = 50
        let stylist = LocalStylist(pool: pool(closet.all, worn: worn))
        let look = Look([.top: closet.oxford.id, .bottom: closet.jeans.id, .shoes: closet.loafers.id])
        let options = stylist.swapOptions(for: .bottom, in: look)
        #expect(options.map(\.item.id).sorted() == [closet.chinos.id, closet.wide.id].sorted())
        #expect(options.map(\.score) == options.map(\.score).sorted(by: >))
        let chinos = try #require(options.first { $0.item.id == closet.chinos.id })
        #expect(chinos.highlights.first == "Waiting 50 days")
        #expect(chinos.highlights.count <= 2)
    }

    @Test func aColdTurnSuggestsAWarmEnoughLayer() {
        let closet = Closet()
        let stylist = LocalStylist(pool: pool(closet.all, context: StyleContext(weather: weather(low: 3, high: 7))))
        let look = Look([.top: closet.tee.id, .bottom: closet.jeans.id, .shoes: closet.sneakers.id])
        #expect(stylist.layer(for: look)?.id == closet.coat.id)
        #expect(stylist.layer(for: look.setting(closet.coat.id, for: .outerwear)) == nil)
        let mild = LocalStylist(pool: pool(closet.all, context: StyleContext(weather: weather(low: 18, high: 24))))
        #expect(mild.layer(for: look) == nil)
    }

    @Test func emptyClosetGivesNoLooks() {
        let stylist = LocalStylist(pool: pool([piece("Lonely tee", .top)]))
        var generator = SeededGenerator(seed: 0)
        #expect(stylist.looks(count: 3, using: &generator).isEmpty)
    }
}
