import GuapoCore
import SwiftUI

/// Stand-in for a cutout that hasn't loaded or has no photo (previews, demo
/// mode): a fabric swatch in the garment's dominant color, honest about being
/// a placeholder instead of a fake drawing of clothes.
struct SwatchPlaceholder: View {
    let color: GarmentColor?
    let label: String?

    init(color: GarmentColor?, label: String? = nil) {
        self.color = color
        self.label = label
    }

    init(item: Item) {
        color = item.dominantColor
        label = item.subcategory ?? item.category.label.lowercased()
    }

    var body: some View {
        let base = color.map(Color.init) ?? Palette.linenMid
        let isLight = (color?.luminance ?? 0.8) > 0.55
        RoundedRectangle(cornerRadius: 14, style: .continuous)
            .fill(
                LinearGradient(
                    colors: [base.opacity(0.92), base],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )
            )
            .overlay(
                // Pinked edge, like a cut fabric sample.
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .strokeBorder(style: StrokeStyle(lineWidth: 1, dash: [2, 3]))
                    .foregroundStyle((isLight ? Palette.ink : Palette.paper).opacity(0.18))
                    .padding(5)
            )
            .overlay(alignment: .bottomLeading) {
                if let label {
                    // Whole or not at all: a clipped "O…" on a thumbnail is noise.
                    ViewThatFits(in: .horizontal) {
                        Text(label)
                            .font(Typography.kicker)
                            .tracking(Typography.kickerTracking)
                            .textCase(.uppercase)
                            .foregroundStyle((isLight ? Palette.ink : Palette.paper).opacity(0.55))
                            .lineLimit(1)
                            .fixedSize()
                            .padding(Spacing.s)
                        Color.clear.frame(width: 0, height: 0)
                    }
                }
            }
            .accessibilityHidden(true)
    }
}

#Preview("Swatches") {
    HStack(spacing: Spacing.m) {
        SwatchPlaceholder(color: .charcoal, label: "overcoat").frame(width: 110, height: 140)
        SwatchPlaceholder(color: .oatmeal, label: "crewneck").frame(width: 110, height: 100)
        SwatchPlaceholder(color: nil).frame(width: 80, height: 80)
    }
    .padding()
    .background(Palette.ground)
}
