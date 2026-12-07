import SwiftUI

/// Display type is Instrument Serif (bundled, OFL). Text is SF Pro via system
/// text styles, so everything scales with Dynamic Type.
nonisolated enum Typography {
    static let serifRegular = "InstrumentSerif-Regular"
    static let serifItalic = "InstrumentSerif-Italic"

    /// Screen titles and look names: 32–38 pt.
    static func display(_ size: CGFloat = 36, italic: Bool = false) -> Font {
        .custom(italic ? serifItalic : serifRegular, size: size, relativeTo: .largeTitle)
    }

    /// Smaller serif for sheet titles and item names.
    static func title(_ size: CGFloat = 28, italic: Bool = false) -> Font {
        .custom(italic ? serifItalic : serifRegular, size: size, relativeTo: .title)
    }

    /// The italic one-line reason under a look.
    static let reason = Font.custom(serifItalic, size: 21, relativeTo: .title3)

    /// Large serif numerals (wardrobe stats).
    static let numeral = Font.custom(serifRegular, size: 30, relativeTo: .title)

    /// Body and buttons: SF Pro 15 pt.
    static let body = Font.subheadline
    static let bodyEmphasis = Font.subheadline.weight(.medium)
    static let button = Font.body.weight(.medium)
    /// Secondary text: SF Pro 13 pt.
    static let small = Font.footnote
    /// Caps labels: ~10.5 pt, 0.2 em tracking.
    static let kicker = Font.caption2.weight(.medium)
    static let kickerTracking: CGFloat = 2.1
}

/// The taupe caps label that sits above titles ("48 PIECES", "NEW PIECE").
struct Kicker: View {
    let text: String
    var color: Color = Palette.taupe

    init(_ text: String, color: Color = Palette.taupe) {
        self.text = text
        self.color = color
    }

    var body: some View {
        Text(text)
            .font(Typography.kicker)
            .tracking(Typography.kickerTracking)
            .textCase(.uppercase)
            .foregroundStyle(color)
            .accessibilityAddTraits(.isHeader)
    }
}

/// A serif title with one italic emphasis word: "Fit, *honestly*", "Swap the *shoes*".
///
/// Swift note: interpolating a `Text` inside a `Text` keeps each part's own
/// font, which is how SwiftUI mixes styles in one line.
struct EditorialTitle: View {
    let lead: String
    let emphasis: String
    var trail: String = ""
    var size: CGFloat = 36
    var color: Color = Palette.ink

    var body: some View {
        let roman = Typography.display(size)
        let italic = Typography.display(size, italic: true)
        Text("\(Text(lead).font(roman))\(Text(emphasis).font(italic))\(Text(trail).font(roman))")
            .foregroundStyle(color)
            .lineSpacing(-4)
            .accessibilityAddTraits(.isHeader)
    }
}

extension EditorialTitle {
    /// Splits a name so its last word is italic: "Oatmeal *crewneck*".
    init(name: String, size: CGFloat = 36, color: Color = Palette.ink) {
        let trimmed = name.trimmingCharacters(in: .whitespaces)
        if let space = trimmed.lastIndex(of: " ") {
            lead = String(trimmed[...space])
            emphasis = String(trimmed[trimmed.index(after: space)...])
        } else {
            lead = ""
            emphasis = trimmed
        }
        self.size = size
        self.color = color
    }
}

#Preview("Type") {
    VStack(alignment: .leading, spacing: Spacing.l) {
        Kicker("Look · Monday")
        EditorialTitle(lead: "The quiet ", emphasis: "layer")
        EditorialTitle(name: "Oatmeal crewneck", size: 30)
        Text("Tonal browns and greys. The coat has waited six weeks for this.")
            .font(Typography.reason)
            .foregroundStyle(Palette.ink)
        Text("Body copy in SF Pro.").font(Typography.body)
    }
    .padding(Spacing.gutter)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Palette.ground)
}
