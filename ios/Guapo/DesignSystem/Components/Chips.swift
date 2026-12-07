import GuapoCore
import SwiftUI

/// The 6 pt terracotta dot: Rediscover, verdicts, stale pieces. Nothing else.
struct AccentDot: View {
    var color: Color = Palette.accent

    var body: some View {
        Circle()
            .fill(color)
            .frame(width: Metrics.accentDot, height: Metrics.accentDot)
            .accessibilityHidden(true)
    }
}

/// A selectable capsule ("Rediscover", "Class", "Dressier").
/// Selected is solid ink; unselected is a hairline outline.
struct ChoiceChip: View {
    let title: String
    let isSelected: Bool
    var showsAccentDot = false
    var onDark = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.xs) {
                if showsAccentDot {
                    AccentDot()
                }
                Text(title)
                    .font(Typography.bodyEmphasis)
                    .lineLimit(1)
            }
            .padding(.horizontal, Spacing.m + 2)
            .frame(minHeight: Metrics.minTapTarget)
            .foregroundStyle(foreground)
            .background {
                if isSelected {
                    Capsule().fill(onDark ? Palette.paper : Palette.ink)
                } else {
                    Capsule().strokeBorder(onDark ? Palette.paper.opacity(0.3) : Palette.outline, lineWidth: 1)
                }
            }
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .animation(.snappy(duration: 0.2), value: isSelected)
    }

    private var foreground: Color {
        if onDark { return isSelected ? Palette.ink : Palette.paper }
        return isSelected ? Palette.paper : Palette.ink
    }
}

/// A small color swatch circle, ringed when selected.
struct ColorSwatch: View {
    let color: GarmentColor
    var size: CGFloat = 28
    var isSelected = false

    var body: some View {
        Circle()
            .fill(Color(color))
            .overlay(Circle().strokeBorder(Palette.ink.opacity(color.luminance > 0.8 ? 0.12 : 0), lineWidth: 1))
            .frame(width: size, height: size)
            .padding(3)
            .overlay(Circle().strokeBorder(isSelected ? Palette.ink : .clear, lineWidth: 1.5))
            .accessibilityLabel(color.label)
    }
}

/// Floating paper label on the stage ("• Coat · not worn in 41 days").
struct StageTag: View {
    let text: String
    var showsDot = true

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.xs) {
            if showsDot { AccentDot() }
            Text(text)
                .font(Typography.small)
                .foregroundStyle(Palette.ink)
                .lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, Spacing.s + 2)
        .padding(.vertical, Spacing.xs + 1)
        // A capsule on one line; rounded corners if large text wraps it to two.
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Palette.paper.opacity(0.94)))
        .paperShadow()
    }
}

#Preview("Chips") {
    VStack(alignment: .leading, spacing: Spacing.m) {
        HStack {
            ChoiceChip(title: "Rediscover", isSelected: false, showsAccentDot: true) {}
            ChoiceChip(title: "Layer", isSelected: true) {}
            ChoiceChip(title: "Date", isSelected: false) {}
        }
        HStack {
            ForEach([GarmentColor.charcoal, .oatmeal, .white, .rust], id: \.self) { color in
                ColorSwatch(color: color, isSelected: color == .oatmeal)
            }
        }
        StageTag(text: "Coat · not worn in 41 days")
    }
    .padding(Spacing.gutter)
    .background(Palette.ground)
}
