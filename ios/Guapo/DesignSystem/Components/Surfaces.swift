import GuapoCore
import SwiftUI
import UIKit

/// The linen stage: radial #F4EFE7 → #EBE4D9 → #E1D9CC with a faint woven
/// grain, so cutouts read as garments laid on fabric rather than stickers.
struct LinenSurface: View {
    var cornerRadius: CGFloat = Radius.stage

    var body: some View {
        RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
            .fill(
                RadialGradient(
                    stops: [
                        .init(color: Palette.linenCenter, location: 0),
                        .init(color: Palette.linenMid, location: 0.62),
                        .init(color: Palette.linenEdge, location: 1),
                    ],
                    center: UnitPoint(x: 0.45, y: 0.38),
                    startRadius: 0,
                    endRadius: 520
                )
            )
            .overlay {
                if let grain = LinenGrain.tile {
                    Image(uiImage: grain)
                        .resizable(resizingMode: .tile)
                        .blendMode(.multiply)
                        .opacity(0.5)
                        .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
                        .allowsHitTesting(false)
                }
            }
            .overlay(
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .strokeBorder(Palette.hairline.opacity(0.9), lineWidth: 1)
            )
    }
}

/// A 160 pt tile of monochrome noise, generated once on the CPU.
///
/// Plain byte noise from a fixed seed: identical every launch and built in
/// well under a millisecond. (A Core Image version cost seconds on first
/// launch in the Simulator while Metal compiled its shaders.)
nonisolated enum LinenGrain {
    static let tile: UIImage? = {
        let side = 320 // pixels, drawn at 2x = 160 pt
        var generator = SeededGenerator(seed: 0x6C_696E_656E)
        var pixels = [UInt8](repeating: 0, count: side * side)
        for index in pixels.indices {
            // Mostly near-white so `multiply` only darkens a touch: 0.81…1.0.
            let noise = Double(generator.next() % 1024) / 1023
            pixels[index] = UInt8(min(255, max(0, (0.92 + (noise - 0.5) * 0.22) * 255)))
        }
        guard let provider = CGDataProvider(data: Data(pixels) as CFData),
              let image = CGImage(
                  width: side, height: side, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: side,
                  space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGBitmapInfo(rawValue: 0),
                  provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent
              )
        else { return nil }
        return UIImage(cgImage: image, scale: 2, orientation: .up)
    }()
}

/// A paper card: the Wardrobe grid's item tiles, sheets, settings rows.
struct PaperCard<Content: View>: View {
    var cornerRadius: CGFloat = Radius.card
    var padding: CGFloat = Spacing.m
    @ViewBuilder let content: Content

    var body: some View {
        content
            .padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .fill(Palette.paper)
            )
            .overlay(
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .strokeBorder(Palette.hairline, lineWidth: 1)
            )
    }
}

/// A 1 px rule in the hairline color.
struct Hairline: View {
    var vertical = false

    var body: some View {
        Rectangle()
            .fill(Palette.hairline)
            .frame(width: vertical ? 1 : nil, height: vertical ? nil : 1)
            .accessibilityHidden(true)
    }
}

#Preview("Surfaces") {
    VStack(spacing: Spacing.l) {
        LinenSurface().frame(height: 320)
        PaperCard { Text("Paper card").font(Typography.body) }
        Hairline()
    }
    .padding(Spacing.gutter)
    .background(Palette.ground)
}
