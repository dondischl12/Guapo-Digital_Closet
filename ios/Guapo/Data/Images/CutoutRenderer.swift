import CoreGraphics
import Foundation
import GuapoCore
import ImageIO
import UIKit

/// Pixels with a mask as their alpha: RGBA, 4 bytes a pixel, rows top to
/// bottom, the alpha *not* premultiplied (the layout GuapoCore's `TouchUp`
/// reads and writes).
nonisolated struct MaskedPixels: Sendable {
    var rgba: [UInt8]
    let width: Int
    let height: Int
}

/// Draws cutouts from a photo and its mask with Core Graphics: cropped to the
/// piece, scaled down, and turned upright when `TouchUp.levelAngle` says so.
/// Thread-safe and synchronous, like `ImageProcessing`.
nonisolated enum CutoutRenderer {
    /// The whole photo with the mask (one byte a pixel, the photo's size) as its alpha.
    static func masked(_ photo: CGImage, mask: [UInt8]) -> MaskedPixels? {
        let width = photo.width
        let height = photo.height
        guard mask.count == width * height,
              var rgba = draw(width: width, height: height, gray: false, placing: { context in
                  context.draw(photo, in: CGRect(x: 0, y: 0, width: width, height: height))
              })
        else { return nil }
        for index in 0..<mask.count {
            rgba[index * 4 + 3] = mask[index]
        }
        return MaskedPixels(rgba: rgba, width: width, height: height)
    }

    /// The piece: the crop of the photo (in pixels, from the top left) with
    /// the mask as its alpha, turned clockwise by `degrees` about its centre,
    /// at most `maxPixelSize` on its long side, trimmed to the piece. Nil when
    /// nothing of the piece is left.
    static func cutout(
        of photo: CGImage,
        mask: CGImage,
        crop: TouchUp.PixelRect,
        degrees: Double,
        maxPixelSize: Int
    ) -> MaskedPixels? {
        let radians = degrees * .pi / 180
        let cosine = abs(cos(radians))
        let sine = abs(sin(radians))
        let turnedWidth = Double(crop.width) * cosine + Double(crop.height) * sine
        let turnedHeight = Double(crop.width) * sine + Double(crop.height) * cosine
        let scale = min(1, Double(maxPixelSize) / max(turnedWidth, turnedHeight))
        let width = max(1, Int((turnedWidth * scale).rounded(.up)))
        let height = max(1, Int((turnedHeight * scale).rounded(.up)))

        // The same placement for the photo and its mask.
        let place = { (context: CGContext, image: CGImage) in
            context.interpolationQuality = .high
            context.translateBy(x: Double(width) / 2, y: Double(height) / 2)
            // Core Graphics counts y upwards, so a negative turn is clockwise on screen.
            context.rotate(by: -radians)
            context.scaleBy(x: scale, y: scale)
            let cropRect = CGRect(
                x: -Double(crop.width) / 2,
                y: -Double(crop.height) / 2,
                width: Double(crop.width),
                height: Double(crop.height)
            )
            context.clip(to: cropRect)
            // The crop's centre at the origin; the image's rows count from the bottom here.
            let centerX = Double(crop.x) + Double(crop.width) / 2
            let centerY = Double(image.height) - (Double(crop.y) + Double(crop.height) / 2)
            context.draw(image, in: CGRect(x: -centerX, y: -centerY, width: Double(image.width), height: Double(image.height)))
        }
        guard var rgba = draw(width: width, height: height, gray: false, placing: { place($0, photo) }),
              let alpha = draw(width: width, height: height, gray: true, placing: { place($0, mask) })
        else { return nil }
        for index in 0..<(width * height) {
            unpremultiply(&rgba, at: index * 4)
            rgba[index * 4 + 3] = alpha[index]
        }
        guard let bounds = TouchUp.opaqueBounds(rgba: rgba, width: width, height: height) else { return nil }
        return MaskedPixels(
            rgba: TouchUp.cropped(rgba: rgba, width: width, height: height, to: bounds),
            width: bounds.width,
            height: bounds.height
        )
    }

    /// A one-byte-a-pixel mask as a grey image, to draw with `cutout(of:mask:…)`.
    static func maskImage(_ mask: [UInt8], width: Int, height: Int) -> CGImage? {
        guard mask.count == width * height, let provider = CGDataProvider(data: Data(mask) as CFData) else { return nil }
        return CGImage(
            width: width,
            height: height,
            bitsPerComponent: 8,
            bitsPerPixel: 8,
            bytesPerRow: width,
            space: CGColorSpaceCreateDeviceGray(),
            bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.none.rawValue),
            provider: provider,
            decode: nil,
            shouldInterpolate: true,
            intent: .defaultIntent
        )
    }

    /// The pixels as an sRGB image with straight alpha, for PNG encoding and display.
    static func image(_ pixels: MaskedPixels) -> CGImage? {
        guard pixels.rgba.count == pixels.width * pixels.height * 4,
              let provider = CGDataProvider(data: Data(pixels.rgba) as CFData)
        else { return nil }
        return CGImage(
            width: pixels.width,
            height: pixels.height,
            bitsPerComponent: 8,
            bitsPerPixel: 32,
            bytesPerRow: pixels.width * 4,
            space: CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.last.rawValue),
            provider: provider,
            decode: nil,
            shouldInterpolate: true,
            intent: .defaultIntent
        )
    }

    // MARK: Private

    /// Draws into a fresh bitmap (sRGB RGBA, premultiplied; or one grey byte a
    /// pixel) and returns its bytes, rows top to bottom.
    private static func draw(
        width: Int,
        height: Int,
        gray: Bool,
        placing: (CGContext) -> Void
    ) -> [UInt8]? {
        let bytesPerPixel = gray ? 1 : 4
        var bytes = [UInt8](repeating: 0, count: width * height * bytesPerPixel)
        let drawn = bytes.withUnsafeMutableBytes { buffer -> Bool in
            guard let context = CGContext(
                data: buffer.baseAddress,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: width * bytesPerPixel,
                space: gray
                    ? CGColorSpaceCreateDeviceGray()
                    : CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: gray ? CGImageAlphaInfo.none.rawValue : CGImageAlphaInfo.premultipliedLast.rawValue
            ) else { return false }
            placing(context)
            return true
        }
        return drawn ? bytes : nil
    }

    /// Core Graphics bitmaps hold premultiplied colour; the touch-up reads straight colour.
    private static func unpremultiply(_ rgba: inout [UInt8], at offset: Int) {
        let alpha = Int(rgba[offset + 3])
        guard alpha > 0, alpha < 255 else { return }
        for channel in 0..<3 {
            rgba[offset + channel] = UInt8(min(255, (Int(rgba[offset + channel]) * 255 + alpha / 2) / alpha))
        }
    }

    // MARK: Quarter turns

    /// The picture shown turned clockwise by quarter turns, without touching
    /// its pixels: for a piece shot lying on its side.
    static func turnedPreview(_ image: UIImage, quarterTurns: Int) -> UIImage {
        let turns = ((quarterTurns % 4) + 4) % 4
        guard turns != 0, let cgImage = image.cgImage else { return image }
        let orientation: UIImage.Orientation = switch turns {
        case 1: .right
        case 2: .down
        default: .left
        }
        return UIImage(cgImage: cgImage, scale: image.scale, orientation: orientation)
    }

    /// The cutout as it's stored: turned clockwise by quarter turns, at most
    /// `storedMaxPixels` on its long side, and written as a palette PNG
    /// (GuapoCore's `IndexedColors`), about a tenth the bytes of the
    /// full-colour one with no difference you'd see.
    static func storedCutout(_ png: Data, quarterTurns: Int) -> Data? {
        guard let pixels = turnedPixels(png, quarterTurns: quarterTurns, maxPixelSize: storedMaxPixels) else { return nil }
        let reduced = IndexedColors.reduce(rgba: pixels.rgba, width: pixels.width, height: pixels.height)
        return IndexedPNG.encode(reduced)
    }

    /// Long side of a stored cutout. The app draws pieces at most 900 px
    /// (`ImageStore.displayMaxPixels`); a little more keeps the website sharp.
    static let storedMaxPixels = 1024

    /// The picture's pixels (straight alpha) turned clockwise by quarter
    /// turns and scaled down to at most `maxPixelSize` on the long side.
    static func turnedPixels(_ data: Data, quarterTurns: Int, maxPixelSize: Int) -> MaskedPixels? {
        let turns = ((quarterTurns % 4) + 4) % 4
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
        else { return nil }
        let sideways = turns.isMultiple(of: 2) == false
        let scale = min(1, Double(maxPixelSize) / Double(max(image.width, image.height)))
        let drawnWidth = Double(image.width) * scale
        let drawnHeight = Double(image.height) * scale
        let width = max(1, Int((sideways ? drawnHeight : drawnWidth).rounded()))
        let height = max(1, Int((sideways ? drawnWidth : drawnHeight).rounded()))
        guard var rgba = draw(width: width, height: height, gray: false, placing: { context in
            context.interpolationQuality = .high
            // Core Graphics is y-up: turning clockwise on screen is a negative angle here.
            context.translateBy(x: CGFloat(width) / 2, y: CGFloat(height) / 2)
            context.rotate(by: -CGFloat(turns) * .pi / 2)
            context.draw(image, in: CGRect(x: -drawnWidth / 2, y: -drawnHeight / 2, width: drawnWidth, height: drawnHeight))
        }) else { return nil }
        for index in 0..<width * height {
            unpremultiply(&rgba, at: index * 4)
        }
        return MaskedPixels(rgba: rgba, width: width, height: height)
    }
}
