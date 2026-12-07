import Foundation
import Testing
@testable import GuapoCore

// MARK: - Copy for on-phone looks

@Suite("Look copy")
struct LookCopyTests {
    @Test func namesFollowColorAndStructure() {
        let closet = Closet()
        #expect(LookCopy.name(for: [closet.tee, closet.jeans, closet.sneakers]) == "The tonal edit")
        #expect(LookCopy.name(for: [closet.oxford, closet.chinos, closet.coat]) == "The light blue layer")
        #expect(LookCopy.name(for: [closet.knit, closet.wide], avoiding: ["The tonal edit"]) == "The tonal mix")
        #expect(LookCopy.name(for: []) == "Today's look")
    }

    @Test func reasonLeadsWithTheLongestWaitingPiece() {
        let closet = Closet()
        let built = pool(closet.all, worn: [closet.loafers.id: 41, closet.oxford.id: 2, closet.chinos.id: 3])
        let reason = LookCopy.reason(for: [.top: closet.oxford, .bottom: closet.chinos, .shoes: closet.loafers], pool: built)
        #expect(reason == "The loafers have waited six weeks for this.")
    }

    @Test func reasonMentionsTheLayerTheWeatherCallsFor() {
        let closet = Closet()
        var worn: [UUID: Int] = [:]
        for item in closet.all { worn[item.id] = 1 }
        let built = pool(closet.all, worn: worn, context: StyleContext(weather: weather(low: 6, high: 11, wet: true)))
        let reason = LookCopy.reason(
            for: [.top: closet.knit, .bottom: closet.jeans, .shoes: closet.sneakers, .outerwear: closet.shell],
            pool: built
        )
        #expect(reason.hasSuffix("The rain jacket handles 6–11° and the rain."))
        #expect(reason.count <= 160)
    }

    @Test func onPhoneLooksGetDistinctNames() {
        let closet = Closet()
        let stylist = LocalStylist(pool: pool(closet.all))
        var generator = SeededGenerator(seed: 11)
        let looks = stylist.styledLooks(count: 3, using: &generator)
        #expect(looks.count == 3)
        #expect(Set(looks.map(\.name)).count == 3)
        #expect(looks.allSatisfy { $0.source == .local && !$0.reason.isEmpty })
    }

    @Test(arguments: [(1, "a day"), (9, "9 days"), (41, "six weeks"), (100, "three months"), (400, "over a year")])
    func durationsReadNaturally(days: Int, text: String) {
        #expect(LookCopy.duration(days: days) == text)
    }
}
