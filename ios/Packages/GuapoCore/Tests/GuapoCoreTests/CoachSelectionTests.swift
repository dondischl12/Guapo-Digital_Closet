import Testing
@testable import GuapoCore

@Suite("Coach selection")
struct CoachSelectionTests {
    @Test func shuffleUsesOtherEquallyGoodBases() {
        let tops = (0..<6).map { piece("Tee \($0)", .top) }
        let stylist = LocalStylist(pool: pool(tops + [piece("Jeans", .bottom)]))
        var rng = SeededGenerator(seed: 42)
        let first = stylist.recommendations(from: [], avoiding: [], using: &rng).map(\.look)
        let next = stylist.recommendations(from: [], avoiding: first, using: &rng).map(\.look)
        #expect(Set(first + next).count == 6)
    }

    @Test func oneRealLookBeatsInventedVariety() {
        let stylist = LocalStylist(pool: pool([piece("Tee", .top), piece("Jeans", .bottom)]))
        var rng = SeededGenerator(seed: 42)
        let first = stylist.recommendations(from: [], avoiding: [], using: &rng)
        #expect(first.count == 1)
        let proposal = first.map { StyledLook(look: $0.look, name: "Test", reason: "Keep this.", source: .stylist, score: $0.score) }
        let next = stylist.recommendations(from: proposal, avoiding: first.map(\.look), using: &rng)
        #expect(next == proposal)
    }

    @Test func graphicHasRoomAgainstASolid() {
        var jersey = piece("Jersey", .top, colors: [.blue])
        jersey.pattern = .graphic
        var print = piece("Print", .bottom)
        print.pattern = .plaid
        var plain = piece("Plain", .bottom)
        plain.pattern = .solid
        let stylist = LocalStylist(pool: pool([jersey, print, plain]))
        let rubric = stylist.rubric
        #expect(rubric.color([.top: jersey, .bottom: plain]) > rubric.color([.top: jersey, .bottom: print]))
        var rng = SeededGenerator(seed: 42)
        let picks = stylist.recommendations(from: [], avoiding: [], using: &rng)
        #expect(picks.first?.look[.bottom] == plain.id)
    }
}
