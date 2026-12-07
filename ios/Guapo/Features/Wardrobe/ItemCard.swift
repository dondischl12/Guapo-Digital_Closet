import GuapoCore
import SwiftUI

/// A Wardrobe tile: the cutout on paper, its name, and one line of story.
struct ItemCard: View {
    let item: Item
    let stats: WearStats?
    let today: CalendarDay

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // Two-up tiles keep to one line each; the single column at accessibility
        // sizes has room to wrap instead of truncating.
        let lines = typeSize.isAccessibilitySize ? 3 : 1
        let isStale = item.isAvailable && Freshness.isStale(item, stats: stats, today: today)
        VStack(alignment: .leading, spacing: Spacing.s) {
            GarmentImage(item: item)
                .frame(height: 148)
                .frame(maxWidth: .infinity)
                .padding(.top, Spacing.xs)
                .garmentShadow()
                .opacity(item.isAvailable ? 1 : 0.55)

            VStack(alignment: .leading, spacing: 3) {
                Text(item.name)
                    .font(Typography.bodyEmphasis)
                    .foregroundStyle(Palette.ink)
                    .lineLimit(lines)
                    .fixedSize(horizontal: false, vertical: true)
                // On the first line's baseline, so the dot stays by the first line when it wraps.
                HStack(alignment: .firstTextBaseline, spacing: Spacing.xxs + 2) {
                    if isStale { AccentDot() }
                    Text(Copy.cardSubtitle(for: item, stats: stats, today: today))
                        .font(Typography.small)
                        .foregroundStyle(Palette.taupe)
                        .lineLimit(lines)
                        .minimumScaleFactor(0.85)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .padding(Spacing.s)
        .background(
            RoundedRectangle(cornerRadius: Radius.card, style: .continuous).fill(Palette.paper)
        )
        .overlay(
            RoundedRectangle(cornerRadius: Radius.card, style: .continuous)
                .strokeBorder(Palette.hairline, lineWidth: 1)
        )
        .contentShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(item.name)
        .accessibilityValue(Copy.cardSubtitle(for: item, stats: stats, today: today))
        .accessibilityAddTraits(.isButton)
    }
}
