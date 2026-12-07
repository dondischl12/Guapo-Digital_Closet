import SwiftUI

// Swift note: a `ButtonStyle` is a reusable look for any `Button`. You apply it
// with `.buttonStyle(.primaryCapsule)`; the static members below make that
// short spelling work (Swift infers the type from context).

/// Black capsule, the one primary action per screen ("Wear this look").
struct PrimaryCapsuleButtonStyle: ButtonStyle {
    var inverted = false
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(Typography.button)
            .foregroundStyle(inverted ? Palette.ink : Palette.paper)
            .frame(maxWidth: .infinity, minHeight: Metrics.primaryButtonHeight)
            .padding(.horizontal, Spacing.l)
            .background(Capsule().fill(inverted ? Palette.paper : Palette.ink))
            .opacity(isEnabled ? 1 : 0.35)
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.spring(duration: 0.25), value: configuration.isPressed)
            .contentShape(Capsule())
    }
}

/// Hairline-outlined capsule for secondary actions ("Show fixes").
struct OutlineCapsuleButtonStyle: ButtonStyle {
    var onDark = false
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(Typography.button)
            .foregroundStyle(onDark ? Palette.paper : Palette.ink)
            .frame(maxWidth: .infinity, minHeight: Metrics.primaryButtonHeight)
            .padding(.horizontal, Spacing.l)
            .background(Capsule().strokeBorder(onDark ? Palette.paper.opacity(0.35) : Palette.outline, lineWidth: 1))
            .opacity(isEnabled ? (configuration.isPressed ? 0.6 : 1) : 0.35)
            .contentShape(Capsule())
    }
}

/// Round ghost button paired with the primary capsule (shuffle, search).
struct GhostCircleButtonStyle: ButtonStyle {
    var diameter: CGFloat = Metrics.primaryButtonHeight
    var filled = false
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 17, weight: .regular))
            .foregroundStyle(filled ? Palette.paper : Palette.ink)
            .frame(width: diameter, height: diameter)
            .background {
                if filled {
                    Circle().fill(Palette.ink)
                } else {
                    Circle().strokeBorder(Palette.outline, lineWidth: 1)
                }
            }
            .opacity(isEnabled ? (configuration.isPressed ? 0.6 : 1) : 0.35)
            .scaleEffect(configuration.isPressed ? 0.95 : 1)
            .animation(.spring(duration: 0.25), value: configuration.isPressed)
            .contentShape(Circle())
    }
}

/// Plain text action, for tertiary choices ("Use a different email").
struct QuietButtonStyle: ButtonStyle {
    var color: Color = Palette.taupe

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(Typography.bodyEmphasis)
            .foregroundStyle(color)
            .frame(minHeight: Metrics.minTapTarget)
            .opacity(configuration.isPressed ? 0.5 : 1)
            .contentShape(Rectangle())
    }
}

extension ButtonStyle where Self == PrimaryCapsuleButtonStyle {
    static var primaryCapsule: PrimaryCapsuleButtonStyle { PrimaryCapsuleButtonStyle() }
    static var primaryCapsuleInverted: PrimaryCapsuleButtonStyle { PrimaryCapsuleButtonStyle(inverted: true) }
}

extension ButtonStyle where Self == OutlineCapsuleButtonStyle {
    static var outlineCapsule: OutlineCapsuleButtonStyle { OutlineCapsuleButtonStyle() }
    static var outlineCapsuleOnDark: OutlineCapsuleButtonStyle { OutlineCapsuleButtonStyle(onDark: true) }
}

extension ButtonStyle where Self == GhostCircleButtonStyle {
    static var ghostCircle: GhostCircleButtonStyle { GhostCircleButtonStyle() }
    static func ghostCircle(diameter: CGFloat, filled: Bool = false) -> GhostCircleButtonStyle {
        GhostCircleButtonStyle(diameter: diameter, filled: filled)
    }
}

extension ButtonStyle where Self == QuietButtonStyle {
    static var quiet: QuietButtonStyle { QuietButtonStyle() }
}

#Preview("Buttons") {
    VStack(spacing: Spacing.m) {
        HStack(spacing: Spacing.s) {
            Button {} label: { Image(systemName: "shuffle") }
                .buttonStyle(.ghostCircle)
                .accessibilityLabel("Shuffle")
            Button("Wear this look") {}
                .buttonStyle(.primaryCapsule)
        }
        Button("Show fixes") {}.buttonStyle(.outlineCapsule)
        Button("Disabled") {}.buttonStyle(.primaryCapsule).disabled(true)
        Button("Use a different email") {}.buttonStyle(.quiet)
    }
    .padding(Spacing.gutter)
    .background(Palette.ground)
}
