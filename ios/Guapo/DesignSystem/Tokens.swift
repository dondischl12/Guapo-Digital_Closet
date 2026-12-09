import GuapoCore
import SwiftUI

// Atelier: editorial luxury on ivory and ink, one terracotta accent.
// Every value here comes from the brief's "Design system: Atelier" table.
// Screens never use raw colors or magic numbers; they use these tokens.

nonisolated enum Palette {
    /// App background.
    static let ground = Color(hex: 0xF6F3EE)
    /// Cards, sheets, tab bar base.
    static let paper = Color(hex: 0xFBF9F5)
    /// Text, primary buttons, active tab.
    static let ink = Color(hex: 0x111110)
    /// Secondary text, caps labels.
    static let taupe = Color(hex: 0x6E6A63)
    /// Dividers.
    static let hairline = Color(hex: 0xE2DCD2)
    /// Ghost-button outlines.
    static let outline = Color(hex: 0xD3CDC3)
    /// Terracotta. 6 pt dots only: Rediscover, verdicts, stale pieces.
    static let accent = Color(hex: 0x9C4A2A)

    /// Linen stage, center → edge.
    static let linenCenter = Color(hex: 0xF4EFE7)
    static let linenMid = Color(hex: 0xEBE4D9)
    static let linenEdge = Color(hex: 0xE1D9CC)

    /// The add-item capture screen, the app's one dark surface.
    static let night = Color(hex: 0x0F0E0D)
    static let nightGlow = Color(hex: 0x2B2722)

    /// Warm brown that garment shadows are tinted with (never pure black on linen).
    static let shadowTint = Color(red: 52 / 255, green: 38 / 255, blue: 24 / 255)
}

nonisolated enum Spacing {
    static let xxs: CGFloat = 4
    static let xs: CGFloat = 8
    static let s: CGFloat = 12
    static let m: CGFloat = 16
    static let l: CGFloat = 24
    static let xl: CGFloat = 32
    static let xxl: CGFloat = 48
    /// Horizontal screen margin.
    static let gutter: CGFloat = 24
}

nonisolated enum Radius {
    static let stage: CGFloat = 34
    static let card: CGFloat = 22
    static let sheet: CGFloat = 24
}

nonisolated enum Metrics {
    static let minTapTarget: CGFloat = 44
    static let primaryButtonHeight: CGFloat = 56
    static let accentDot: CGFloat = 6
    /// Room under a tab's scroll content, above the home indicator, for the
    /// floating tab bar: its height plus a little air.
    static let tabBarClearance: CGFloat = 84
}

nonisolated extension Color {
    /// `Color(hex: 0x111110)`
    init(hex: UInt32, opacity: Double = 1) {
        self.init(
            .sRGB,
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255,
            opacity: opacity
        )
    }

    init(_ garmentColor: GarmentColor) {
        self.init(hex: garmentColor.hex)
    }
}

// MARK: - Garment shadow

extension View {
    /// The two-layer shadow that makes cutouts sit on the linen:
    /// `0 16 18 rgba(52,38,24,.20)` + `0 2 3 rgba(52,38,24,.14)`.
    /// SwiftUI's radius is roughly half a CSS blur, hence 9 and 1.5.
    func garmentShadow(isEnabled: Bool = true) -> some View {
        // A soft, close shadow, as a piece lying on paper casts.
        shadow(color: Palette.shadowTint.opacity(isEnabled ? 0.16 : 0), radius: 8, x: 0, y: 6)
            .shadow(color: Palette.shadowTint.opacity(isEnabled ? 0.12 : 0), radius: 1.5, x: 0, y: 1.5)
    }

    /// Soft lift for paper cards and floating chrome.
    func paperShadow() -> some View {
        shadow(color: Palette.shadowTint.opacity(0.08), radius: 14, x: 0, y: 8)
    }
}
