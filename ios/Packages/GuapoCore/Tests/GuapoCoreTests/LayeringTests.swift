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
        #expect(!Layering.isMidLayer(piece("Hoodie-ish coat", .outerwear, sub: "hoodie")), "only tops")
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
        let wrongSlot = stylist.problems(with: [.top: quarterZip.id, .bottom: jeans.id, .shoes: loafers.id])
        #expect(wrongSlot.contains(.wrongSlot(.top)), "the quarter-zip goes over the shirt, not instead of it")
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
