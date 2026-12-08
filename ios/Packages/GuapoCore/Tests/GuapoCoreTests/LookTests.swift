import Foundation
import Testing
@testable import GuapoCore

@Suite("Look")
struct LookTests {
    @Test func fullBodyAndSeparatesAreExclusive() {
        let (top, bottom, dress) = (UUID(), UUID(), UUID())
        var look = Look([.top: top, .bottom: bottom])
        look.set(dress, for: .fullBody)
        #expect(look[.top] == nil && look[.bottom] == nil && look[.fullBody] == dress)
        look.set(top, for: .top)
        #expect(look[.fullBody] == nil && look[.top] == top)
    }

    @Test func anItemOccupiesOneSlot() {
        let id = UUID()
        var look = Look([.top: id])
        look.set(id, for: .outerwear)
        #expect(look[.top] == nil && look[.outerwear] == id)
    }

    @Test func itemIDsFollowSlotOrder() {
        let (coat, shoes, top) = (UUID(), UUID(), UUID())
        let look = Look([.shoes: shoes, .top: top, .outerwear: coat])
        #expect(look.itemIDs == [coat, top, shoes])
    }

    @Test func pruningDropsMissingPieces() {
        let (top, shoes) = (UUID(), UUID())
        let look = Look([.top: top, .shoes: shoes]).pruned(keeping: [shoes])
        #expect(look.itemIDs == [shoes])
    }
}

@Suite("Look builder")
struct LookBuilderTests {
    let snapshot = SampleCloset.snapshot(today: testToday, calendar: boston)

    var builder: LookBuilder {
        LookBuilder(items: snapshot.items, stats: snapshot.stats, today: testToday, calendar: boston)
    }

    @Test func candidatesExcludeLaundryAndStoredPieces() {
        let tops = builder.candidates(for: .top).map(\.name)
        #expect(!tops.contains("Cream heavyweight tee"), "in the wash")
        let layers = builder.candidates(for: .outerwear).map(\.name)
        #expect(!layers.contains("Black down puffer"), "stored")
    }

    @Test func candidatesPutInSeasonFirstThenLongestWaiting() {
        let season = Season.current(for: testToday)
        let shoes = builder.candidates(for: .shoes)
        let inSeason = shoes.map { $0.seasons.isEmpty || $0.seasons.contains(season) }
        #expect(inSeason == inSeason.sorted { $0 && !$1 }, "in-season pieces come first")
        for group in [true, false] {
            let idle = zip(shoes, inSeason).filter { $0.1 == group }.map { builder.idleDays($0.0) }
            #expect(idle == idle.sorted(by: >), "longest waiting first within each group")
        }
        #expect(shoes.map(\.name) == ["Black penny loafers", "Suede boots", "White sneakers"])
    }

    @Test func swapOptionsNeverOfferTheCurrentPiece() {
        let look = SampleCloset.signatureLook
        let options = builder.swapOptions(for: .shoes, in: look)
        #expect(!options.contains { $0.id == look[.shoes] })
        #expect(!options.isEmpty)
    }

    @Test func winterSuggestionsAreCompleteAndWearable() {
        var generator = SeededGenerator(seed: 7)
        for _ in 0..<50 {
            let look = builder.suggest(using: &generator)
            #expect(look[.top] != nil && look[.bottom] != nil && look[.shoes] != nil)
            #expect(look[.outerwear] != nil, "December adds a layer")
            for id in look.itemIDs {
                #expect(builder.item(id)?.isAvailable == true)
            }
        }
    }

    @Test func rediscoverAlwaysIncludesAStalePiece() {
        var generator = SeededGenerator(seed: 42)
        for _ in 0..<100 {
            let look = builder.suggest(rediscover: true, using: &generator)
            let narrative = builder.narrative(for: look)
            #expect(narrative.staleCount >= 1)
            #expect(narrative.longestWaiting != nil)
        }
    }

    @Test func suggestionsAreReproducibleForASeed() {
        var a = SeededGenerator(seed: 2026)
        var b = SeededGenerator(seed: 2026)
        #expect(builder.suggest(using: &a) == builder.suggest(using: &b))
    }

    @Test func idlePiecesSurfaceMoreOftenThanFavorites() {
        var generator = SeededGenerator(seed: 1)
        var counts: [String: Int] = [:]
        for _ in 0..<2000 {
            if let id = builder.suggest(includeOuterwear: false, using: &generator)[.bottom],
               let name = builder.item(id)?.name
            {
                counts[name, default: 0] += 1
            }
        }
        // Olive cargos: 58 idle days. Indigo straight jeans: worn 2 days ago.
        #expect((counts["Olive cargos"] ?? 0) > (counts["Indigo straight jeans"] ?? 0) * 3)
        #expect((counts["Indigo straight jeans"] ?? 0) > 0, "favorites still show up")
    }

    @Test func singleSlotPicksRespectExclusionsAndAvailability() throws {
        var generator = SeededGenerator(seed: 9)
        let beanie = builder.candidates(for: .accessory).first
        #expect(beanie?.name == "Grey ribbed beanie")
        #expect(builder.suggestPiece(for: .accessory, using: &generator)?.id == beanie?.id)
        #expect(try builder.suggestPiece(for: .accessory, excluding: [#require(beanie?.id)], using: &generator) == nil)
        // The stored puffer is never offered.
        for _ in 0..<200 {
            #expect(builder.suggestPiece(for: .outerwear, using: &generator)?.name != "Black down puffer")
        }
    }

    @Test func aClosetWithoutBottomsFallsBackGracefully() {
        let onlyTop = makeItem("Tee", .top)
        let builder = LookBuilder(items: [onlyTop], stats: [:], today: testToday, calendar: boston)
        var generator = SeededGenerator(seed: 3)
        #expect(builder.suggest(using: &generator).itemIDs == [onlyTop.id])
        let empty = LookBuilder(items: [], stats: [:], today: testToday, calendar: boston)
        #expect(empty.suggest(using: &generator).isEmpty)
    }

    @Test func narrativeOnlyCallsOutGenuinelyStalePieces() throws {
        let fresh = try Look([.shoes: #require(builder.candidates(for: .shoes).last?.id)])
        #expect(builder.narrative(for: fresh).longestWaiting == nil)
        let signature = builder.narrative(for: SampleCloset.signatureLook)
        #expect(signature.longestWaiting?.name == "Long charcoal coat")
        #expect(signature.longestWaitingDays == 41)
    }

    @Test func flatLayPiecesCarryPairRendering() throws {
        let boots = try #require(builder.candidates(for: .shoes).first { $0.name == "Suede boots" })
        let look = Look([.shoes: boots.id])
        let pieces = builder.flatLayPieces(for: look, aspectRatios: [:])
        #expect(pieces.first?.drawsAsPair == true)
    }
}

@Suite("Item draft")
struct ItemDraftTests {
    let tags = ItemTags(
        name: "White leather sneakers", category: .shoes, subcategory: "sneakers", colors: [.white, .grey],
        pattern: .solid, formality: 2, seasons: [.summer, .spring], warmth: 2, fit: .regular,
        vibes: [.minimal], fabric: "leather", brand: "Common Projects"
    )

    @Test func prefillsFromTagsAndVision() {
        let draft = ItemDraft(tags: tags, singleShoe: true)
        #expect(draft.singleShoe)
        #expect(draft.brand == "Common Projects")
        #expect(ItemDraft(tags: tags, singleShoe: false).singleShoe == false)
    }

    @Test func singleShoeOnlyAppliesToShoes() {
        var draft = ItemDraft(tags: tags, singleShoe: true)
        draft.category = .top
        let item = draft.makeItem(id: UUID(), owner: UUID())
        #expect(!item.singleShoe)
    }

    @Test func makeItemNormalizesAndPlacesPhotosInTheOwnersFolder() {
        var draft = ItemDraft(tags: tags)
        draft.name = "  White leather sneakers "
        draft.subcategory = " Sneakers "
        draft.brand = "   "
        draft.fitNotes = "Run half a size big"
        let owner = UUID()
        let id = UUID()
        let item = draft.makeItem(id: id, owner: owner)
        #expect(item.name == "White leather sneakers")
        #expect(item.subcategory == "sneakers")
        #expect(item.brand == nil)
        #expect(item.seasons == [.spring, .summer], "canonical season order")
        #expect(item.cutoutPath == StoragePath.cutout(owner: owner, item: id))
    }

    @Test func validatesNameAndColors() {
        var draft = ItemDraft(tags: tags)
        #expect(draft.isValid)
        draft.name = " "
        draft.colors = []
        #expect(draft.issues == [.nameMissing, .colorMissing])
    }

    @Test func nameLimitCountsCodePointsLikeTheDatabase() {
        // `items.name` is checked with char_length (code points); each "👍🏽"
        // is one character but two code points.
        var draft = ItemDraft(tags: tags)
        draft.name = String(repeating: "👍🏽", count: 30)
        #expect(draft.isValid, "60 code points")
        draft.name = String(repeating: "👍🏽", count: 31)
        #expect(draft.issues == [.nameTooLong], "31 characters, but 62 code points")
        draft.name = " " + String(repeating: "a", count: 60) + " "
        #expect(draft.isValid, "measured after trimming")
        draft.name = String(repeating: "a", count: 61)
        #expect(draft.issues == [.nameTooLong])
    }

    @Test func togglingRespectsLimitsAndOrder() {
        var draft = ItemDraft()
        for color in [GarmentColor.navy, .white, .grey, .red] {
            draft.toggle(color)
        }
        #expect(draft.colors == [.navy, .white, .grey], "a fourth color is ignored")
        draft.toggle(.navy)
        #expect(draft.colors == [.white, .grey])
    }

    @Test func roundTripsThroughAnItem() {
        let item = makeItem("Olive cargos", .bottom, colors: [.olive])
        #expect(ItemDraft(item: item).applied(to: item) == item)
    }
}
