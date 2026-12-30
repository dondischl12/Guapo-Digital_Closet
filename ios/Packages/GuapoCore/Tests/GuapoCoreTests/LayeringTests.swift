import Foundation
import Testing
@testable import GuapoCore

@Suite("Layering")
struct LayeringTests {
    let shirt = piece("Blue oxford", .top, sub: "oxford shirt", colors: [.lightBlue], formality: 3, warmth: 2)
    let quarterZip = piece("Grey quarter-zip", .top, sub: "quarter-zip", colors: [.grey], formality: 3, warmth: 3)
    let hoodie = piece("Black hoodie", .top, sub: "hoodie", colors: [.black], formality: 1, warmth: 3)
    let jeans = piece("Dark jeans", .bottom, sub: "jeans", colors: [.navy], formality: 2)
    let loafers = piece("Loafers", .shoes, sub: "loafers", colors: [.brown], formality: 3)
    let parka = piece("Parka", .outerwear, sub: "parka", colors: [.olive], formality: 2, warmth: 5)

    @Test func knitsSweatshirtsAndOvershirtsAreMidLayers() {
        for sub in ["quarter-zip", "Cable-knit sweater", "crewneck", "cardigan", "hoodie", "sweatshirt", "overshirt"] {
            #expect(Layering.isMidLayer(piece(sub, .top, sub: sub)), "\(sub)")
        }
        for sub in ["t-shirt", "crewneck tee", "oxford shirt", "polo", "turtleneck", "tank"] {
            #expect(!Layering.isMidLayer(piece(sub, .top, sub: sub)), "\(sub)")
        }
        #expect(Layering.isMidLayer(piece("Black hoodie", .outerwear, sub: "hoodie")), "specific type corrects a broad category")
        #expect(!Layering.isMidLayer(piece("Mystery", .top)), "no subcategory, no guess")
    }

    @Test func aMidLayerGoesOverABaseTopOrStandsInWhenThereIsNone() {
        let withBase = Layering.slots(for: [shirt, quarterZip, jeans])
        #expect(withBase[quarterZip.id] == .layer)
        #expect(withBase[shirt.id] == .top)
        let withoutBase = Layering.slots(for: [quarterZip, hoodie, jeans])
        #expect(withoutBase[quarterZip.id] == .top)
        #expect(withoutBase[hoodie.id] == .top)
    }

    @Test func thePoolPutsTheQuarterZipOverTheShirt() {
        let pool = pool([shirt, quarterZip, jeans, loafers], context: StyleContext(weather: weather(low: 6, high: 11)))
        #expect(pool.candidates(for: .layer).map(\.id) == [quarterZip.id])
        #expect(pool.candidates(for: .top).map(\.id) == [shirt.id])
        #expect(pool.canMakeLook)
    }

    @Test func aMidLayerIsLeftOutOnAWarmDay() {
        let pool = pool([shirt, quarterZip, jeans, loafers], context: StyleContext(weather: weather(low: 22, high: 29)))
        #expect(pool.candidates(for: .layer).isEmpty)
        #expect(pool.candidates(for: .top).map(\.id) == [shirt.id])
    }

    @Test func coldDayLooksLayerAShirtUnderTheQuarterZip() {
        let pool = pool(
            [shirt, quarterZip, jeans, loafers, parka],
            context: StyleContext(weather: weather(low: 2, high: 7))
        )
        let stylist = LocalStylist(pool: pool)
        var generator = SeededGenerator(seed: 3)
        let looks = stylist.looks(count: 1, using: &generator)
        let look = looks.first?.look
        #expect(look?[.layer] == quarterZip.id)
        #expect(look?[.top] == shirt.id, "the shirt stays under the quarter-zip")
        #expect(look?[.outerwear] == parka.id)
    }

    @Test func aLayerWithoutATopUnderItIsNotALook() {
        let stylist = LocalStylist(pool: pool([shirt, quarterZip, jeans, loafers]))
        let problems = stylist.problems(with: [.layer: quarterZip.id, .bottom: jeans.id, .shoes: loafers.id])
        #expect(problems.contains(.noBase))
        let wrongSlot = stylist.problems(with: [.top: loafers.id, .bottom: jeans.id, .shoes: loafers.id])
        #expect(wrongSlot.contains(.wrongSlot(.top)), "shoes cannot become tops")
    }

    @Test func theLayerIsTheTopYouSeeAndAddsWarmth() {
        let rubric = OutfitRubric(
            context: StyleContext(weather: weather(low: 6, high: 11)),
            preferences: FitPreferences(profile: .empty),
            idleDays: [:]
        )
        let alone = rubric.score([.top: shirt, .bottom: jeans, .shoes: loafers])
        let layered = rubric.score([.layer: quarterZip, .top: shirt, .bottom: jeans, .shoes: loafers])
        #expect(layered[.context] > alone[.context], "a layer makes a cool day without a coat work")
        #expect(OutfitRubric.visibleTop([.layer: quarterZip, .top: shirt]) == quarterZip)
    }

    @Test func theWireSendsTheLayerSlot() {
        let pool = pool([shirt, quarterZip, jeans, loafers], context: StyleContext(weather: weather(low: 6, high: 11)))
        let request = StyleRequest(mode: .outfits, count: 3, pool: pool, profile: .empty)
        let slots = Dictionary(uniqueKeysWithValues: request.candidates.map { ($0.name, $0.slot) })
        #expect(slots["Grey quarter-zip"] == .layer)
        #expect(slots["Blue oxford"] == .top)
    }
}

@Suite("Complete outfits in cool weather")
struct CoolDayTests {
    let tee = piece("T-shirt", .top, warmth: 2)
    let thermal = piece("Long-sleeve undershirt", .top, warmth: 2)
    let hoodie = piece("Grey hoodie", .top, warmth: 3)
    let knit = piece("Long-sleeve knit", .top, warmth: 3)
    let suede = piece("Suede jacket", .top, warmth: 2, fabric: "suede")
    let coat = piece("Wool coat", .outerwear, warmth: 4)
    let parka = piece("Winter parka", .outerwear, warmth: 5)
    let jeans = piece("Jeans", .bottom)
    let dry = weather(low: 8, high: 12)

    @Test func typedAndUntypedPiecesStayDistinct() {
        #expect(Layering.role(of: suede) == .outerwear)
        #expect(Layering.role(of: hoodie) == .layer)
        #expect(Layering.kind(thermal) == .base)
        #expect(Layering.kind(piece("Old name", .top, sub: "suede jacket")) == .jacket)
        #expect(Layering.kind(piece("Old name", .top, sub: "crewneck tee")) == .tee)
        #expect(Layering.kind(piece("Grey coat", .outerwear, sub: "hooded parka")) == .coat)
    }

    @Test func eightDegreesOffersAlternativesWithoutWinterBulk() {
        let closet = pool([tee, hoodie, suede, coat, parka, jeans], context: StyleContext(weather: dry))
        #expect(closet.candidates(for: .outerwear).contains(suede))
        #expect(closet.candidates(for: .outerwear).contains(coat))
        #expect(!closet.candidates(for: .outerwear).contains(parka))
        let stylist = LocalStylist(pool: closet)
        let campus = Look([.top: tee.id, .layer: hoodie.id, .bottom: jeans.id])
        #expect(stylist.layer(for: campus) == nil)
        #expect(stylist.score(campus) > stylist.score(campus.setting(coat.id, for: .outerwear)))
        #expect(stylist.swapOptions(for: .outerwear, in: campus).allSatisfy { $0.item.id != hoodie.id })
        #expect(stylist.swapOptions(for: .top, in: campus).allSatisfy { $0.item.id != suede.id })
        #expect(CandidatePool.suits(parka, weather(low: -4, high: 0)))
    }

    @Test func sameWeatherDifferentPlans() {
        let campus: [OutfitSlot: Item] = [.top: tee, .layer: hoodie, .bottom: jeans]
        let dinner: [OutfitSlot: Item] = [.top: knit, .outerwear: suede, .bottom: jeans]
        let school = OutfitRubric(pool: pool([], context: StyleContext(occasion: .school, weather: dry)))
        let date = OutfitRubric(pool: pool([], context: StyleContext(occasion: .date, weather: dry)))
        #expect(school.contextFit(campus) > school.contextFit(dinner))
        #expect(date.contextFit(dinner) > date.contextFit(campus))
        let rain = weather(low: 8, high: 12, wet: true)
        #expect(date.weatherFit(dinner, dry) > date.weatherFit(dinner, rain))
    }

    @Test func anUnderlayerNeedsCoverageAndAKnitCanStandAlone() {
        let stylist = LocalStylist(pool: pool([thermal, knit, jeans, suede], context: StyleContext(weather: dry)))
        #expect(!stylist.problems(with: [.top: thermal.id, .bottom: jeans.id]).isEmpty)
        #expect(stylist.problems(with: [.top: thermal.id, .layer: knit.id, .bottom: jeans.id]).isEmpty)
        #expect(stylist.problems(with: [.top: knit.id, .outerwear: suede.id, .bottom: jeans.id]).isEmpty)
        var generator = SeededGenerator(seed: 8)
        let looks = stylist.recommendations(from: [], avoiding: [], using: &generator)
        #expect(looks.contains { $0.look[.top] == knit.id && $0.look[.outerwear] == suede.id })
    }
}
