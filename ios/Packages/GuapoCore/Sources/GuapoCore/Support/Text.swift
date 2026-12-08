import Foundation

extension String {
    /// The longest run of whole characters from the start that fits in
    /// `limit` UTF-16 units; never splits a character.
    ///
    /// `prefix(n)` counts characters (grapheme clusters), while the Edge
    /// Functions' zod limits count UTF-16 units and Postgres's `char_length`
    /// counts code points: "👍🏽" is 1 character, 2 code points and 4 UTF-16
    /// units. Clipping by UTF-16 units satisfies all three, and for plain text
    /// it is exactly `prefix(limit)`. Matches `clip` in the website's
    /// `web/src/core/support/text.ts`.
    public func clipped(to limit: Int) -> String {
        guard utf16.count > limit else { return self }
        var end = startIndex
        var used = 0
        while end < endIndex {
            let next = index(after: end)
            used += self[end..<next].utf16.count
            if used > limit { break }
            end = next
        }
        return String(self[..<end])
    }
}
