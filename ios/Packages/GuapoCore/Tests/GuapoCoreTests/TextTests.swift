import Testing
@testable import GuapoCore

@Suite("Text")
struct TextTests {
    /// One character, two code points, four UTF-16 units.
    let thumbs = "👍🏽"

    @Test func plainTextClipsLikePrefix() {
        #expect("Night shift".clipped(to: 5) == "Night")
        #expect("Night".clipped(to: 5) == "Night")
        #expect("Night".clipped(to: 60) == "Night")
        #expect("".clipped(to: 3).isEmpty)
        #expect("abc".clipped(to: 0).isEmpty)
    }

    @Test func clipsByUTF16UnitsWithoutSplittingACharacter() {
        #expect(thumbs.count == 1 && thumbs.unicodeScalars.count == 2 && thumbs.utf16.count == 4)
        // prefix(60) would keep all 31 (62 code points, 124 UTF-16 units).
        let clipped = String(repeating: thumbs, count: 31).clipped(to: 60)
        #expect(clipped == String(repeating: thumbs, count: 15))
        #expect("ab\(thumbs)".clipped(to: 5) == "ab", "a whole emoji or none of it")
        #expect("ab\(thumbs)".clipped(to: 6) == "ab\(thumbs)")

        let family = "👨‍👩‍👧" // one character, eight UTF-16 units
        #expect("x\(family)y".clipped(to: 8) == "x")
        #expect("x\(family)y".clipped(to: 9) == "x\(family)")
        #expect("e\u{301}x".clipped(to: 1).isEmpty, "a combining accent stays with its letter")
    }
}
