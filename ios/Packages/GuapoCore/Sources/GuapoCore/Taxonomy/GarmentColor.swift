import Foundation

/// The fixed color palette garments are tagged with. A controlled vocabulary
/// (rather than free text) is what lets v1 score color harmony: warm vs cool,
/// neutral base plus at most one accent.
public enum GarmentColor: String, CaseIterable, Codable, Sendable, Identifiable {
    case black, charcoal, grey
    case lightGrey = "light_grey"
    case white, cream, oatmeal, beige, tan, camel, brown, chocolate, khaki, olive, sage
    case forestGreen = "forest_green"
    case green, navy, indigo, blue
    case lightBlue = "light_blue"
    case burgundy, red, rust, orange, mustard, yellow, pink, purple, lavender

    public enum Temperature: String, Sendable {
        case warm, cool, neutral
    }

    public var id: String { rawValue }

    public var label: String {
        switch self {
        case .lightGrey: "Light grey"
        case .forestGreen: "Forest green"
        case .lightBlue: "Light blue"
        default: rawValue.capitalized
        }
    }

    /// 0xRRGGBB swatch color.
    public var hex: UInt32 {
        switch self {
        case .black: 0x1A1A1A
        case .charcoal: 0x3B3B3D
        case .grey: 0x8C8C8C
        case .lightGrey: 0xC9C9C7
        case .white: 0xF7F7F5
        case .cream: 0xEFE6D2
        case .oatmeal: 0xD9CCB4
        case .beige: 0xD6C3A1
        case .tan: 0xC2A178
        case .camel: 0xB8864B
        case .brown: 0x7A5233
        case .chocolate: 0x4E3326
        case .khaki: 0xA89F7A
        case .olive: 0x6B6B3A
        case .sage: 0xA3B09A
        case .forestGreen: 0x2F4A36
        case .green: 0x4E8A4F
        case .navy: 0x1F2A44
        case .indigo: 0x33406E
        case .blue: 0x3E6DB5
        case .lightBlue: 0xA9C4E0
        case .burgundy: 0x6D2433
        case .red: 0xB3322E
        case .rust: 0xA4512B
        case .orange: 0xD9772B
        case .mustard: 0xC99A2E
        case .yellow: 0xE8C94A
        case .pink: 0xE3A6B4
        case .purple: 0x6B4C8A
        case .lavender: 0xB9A8D6
        }
    }

    /// "#RRGGBB", matching taxonomy.json.
    public var hexString: String {
        let digits = String(hex, radix: 16, uppercase: true)
        return "#" + String(repeating: "0", count: max(0, 6 - digits.count)) + digits
    }

    public var temperature: Temperature {
        switch self {
        case .black, .white: .neutral
        case .charcoal, .grey, .lightGrey, .sage, .forestGreen, .green, .navy, .indigo, .blue, .lightBlue,
             .purple, .lavender:
            .cool
        case .cream, .oatmeal, .beige, .tan, .camel, .brown, .chocolate, .khaki, .olive, .burgundy, .red,
             .rust, .orange, .mustard, .yellow, .pink:
            .warm
        }
    }

    /// Neutrals can anchor any outfit; non-neutrals count as accents.
    public var isNeutral: Bool {
        switch self {
        case .black, .charcoal, .grey, .lightGrey, .white, .cream, .oatmeal, .beige, .tan, .camel, .brown,
             .chocolate, .khaki, .olive, .navy, .indigo:
            true
        default:
            false
        }
    }

    /// Relative luminance (0 dark … 1 light), for light–dark contrast and legible overlays.
    public var luminance: Double {
        func channel(_ shift: UInt32) -> Double {
            let value = Double((hex >> shift) & 0xFF) / 255
            return value <= 0.03928 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0)
    }
}
