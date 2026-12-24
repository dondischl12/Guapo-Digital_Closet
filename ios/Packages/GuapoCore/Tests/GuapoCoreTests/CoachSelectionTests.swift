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

extension CoachSelectionTests {
    @Test func namedColorAndExclusionReverseTheRanking() {
        let red = piece("Cherry", .top, colors: [.red])
        let black = piece("Black", .top)
        let include = OutfitRubric(pool: pool([red, black], context: StyleContext(request: "red")))
        let exclude = OutfitRubric(pool: pool([red, black], context: StyleContext(request: "avoid red")))
        #expect(include.contextFit([.top: red]) > include.contextFit([.top: black]))
        #expect(exclude.contextFit([.top: red]) < exclude.contextFit([.top: black]))
    }

    @Test func aNamedVibeChangesTheBetterTop() {
        let casual = piece("Tee", .top, vibes: [.streetwear])
        let dressy = piece("Polo", .top, vibes: [.prep])
        let rubric = OutfitRubric(pool: pool([casual, dressy], context: StyleContext(request: "streetwear")))
        #expect(rubric.contextFit([.top: casual]) > rubric.contextFit([.top: dressy]))
    }

    @Test func trainingDoesNotFavorDenimOrDressShoes() {
        let rubric = OutfitRubric(pool: pool([], context: StyleContext(occasion: .gym)))
        let shorts = piece("Shorts", .bottom)
        let shoes = piece("Trainers", .shoes)
        let target = rubric.contextFit([.bottom: shorts, .shoes: shoes])
        #expect(target > rubric.contextFit([.bottom: piece("Jeans", .bottom), .shoes: shoes]))
        #expect(target > rubric.contextFit([.bottom: shorts, .shoes: piece("Loafers", .shoes)]))
    }

    @Test func aWeakProposalCanLoseToTheLocalCloset() {
        let tee = piece("Tee", .top)
        let better = piece("Clean jeans", .bottom)
        let other = piece("Chinos", .bottom)
        let stylist = LocalStylist(pool: pool([tee, better, other]))
        var rng = SeededGenerator(seed: 7)
        var look = Look()
        look.set(tee.id, for: .top)
        look.set(other.id, for: .bottom)
        let weak = StyledLook(look: look, name: "Weak", reason: "Example", source: .stylist, score: 0.1)
        let selected = stylist.recommendations(from: [weak], avoiding: [], using: &rng)
        #expect(selected.first?.look[.bottom] == better.id)
        #expect(selected.first?.source == .local)
    }
}
