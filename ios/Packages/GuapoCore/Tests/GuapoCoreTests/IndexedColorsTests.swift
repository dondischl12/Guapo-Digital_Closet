import CoreGraphics
import Foundation
import ImageIO
import Testing
@testable import GuapoCore

@Suite("Indexed colours")
struct IndexedColorsTests {
    /// A few flat colours on a transparent background: fewer than 256, so
    /// every one survives exactly.
    private func flatScene(width: Int = 40, height: Int = 30) -> [UInt8] {
        let colours: [[UInt8]] = [[200, 30, 40, 255], [20, 120, 60, 255], [240, 240, 235, 255], [30, 30, 90, 128]]
        var rgba = [UInt8](repeating: 0, count: width * height * 4)
        for y in 0..<height {
            for x in 4..<width - 4 {
                let colour = colours[(x / 8 + y / 10) % colours.count]
                rgba.replaceSubrange((y * width + x) * 4..<(y * width + x) * 4 + 4, with: colour)
            }
        }
        return rgba
    }

    /// Smooth shading in every direction: far more colours than a palette holds.
    private func gradient(width: Int = 160, height: Int = 120) -> [UInt8] {
        var rgba = [UInt8](repeating: 0, count: width * height * 4)
        for y in 0..<height {
            for x in 0..<width {
                let offset = (y * width + x) * 4
                rgba[offset] = UInt8(40 + x * 180 / width)
                rgba[offset + 1] = UInt8(60 + y * 150 / height)
                rgba[offset + 2] = UInt8(90 + (x + y) * 120 / (width + height))
                rgba[offset + 3] = x < 6 ? UInt8(x * 40) : 255
            }
        }
        return rgba
    }

    private func expanded(_ image: IndexedColors.Image) -> [UInt8] {
        image.indices.flatMap { index in image.palette[Int(index) * 4..<Int(index) * 4 + 4] }
    }

    @Test func fewColoursComeBackExactly() {
        let scene = flatScene()
        let image = IndexedColors.reduce(rgba: scene, width: 40, height: 30)
        #expect(image.colorCount == 5)
        #expect(expanded(image) == scene)
    }

    @Test func transparentPixelsUseEntryZeroAndVisibleOnesNever() {
        let scene = gradient()
        let image = IndexedColors.reduce(rgba: scene, width: 160, height: 120)
        #expect(Array(image.palette[0..<4]) == [0, 0, 0, 0])
        for (pixel, index) in image.indices.enumerated() {
            #expect((scene[pixel * 4 + 3] == 0) == (index == 0))
        }
    }

    /// Mean and worst difference, per colour channel, between the two images
    /// averaged over square patches (dithering trades exact pixels for the
    /// right colour over a small patch).
    private func patchError(_ lhs: [UInt8], _ rhs: [UInt8], width: Int, height: Int, size: Int) -> (mean: Double, worst: Double) {
        var total = 0.0
        var count = 0
        var worst = 0.0
        // The first columns fade in from transparent; compare the solid part.
        for patchY in stride(from: 0, to: height - size + 1, by: size) {
            for patchX in stride(from: 8, to: width - size + 1, by: size) {
                for channel in 0..<3 {
                    var difference = 0
                    for y in patchY..<patchY + size {
                        for x in patchX..<patchX + size {
                            let offset = (y * width + x) * 4 + channel
                            difference += Int(lhs[offset]) - Int(rhs[offset])
                        }
                    }
                    let error = abs(Double(difference)) / Double(size * size)
                    total += error
                    count += 1
                    worst = max(worst, error)
                }
            }
        }
        return (total / Double(count), worst)
    }

    @Test func smoothShadingKeepsItsColour() {
        let scene = gradient(width: 160, height: 120)
        let image = IndexedColors.reduce(rgba: scene, width: 160, height: 120)
        #expect(image.colorCount <= 256)
        let result = expanded(image)
        // Out of 255: half a step on average, a few at worst.
        #expect(patchError(scene, result, width: 160, height: 120, size: 4).mean < 1)
        #expect(patchError(scene, result, width: 160, height: 120, size: 8).worst < 4)
    }

    @Test func softEdgesKeepTheirTransparency() {
        let scene = gradient()
        let result = expanded(IndexedColors.reduce(rgba: scene, width: 160, height: 120))
        for pixel in 0..<160 * 120 where scene[pixel * 4 + 3] > 0 {
            #expect(abs(Int(scene[pixel * 4 + 3]) - Int(result[pixel * 4 + 3])) <= 16)
        }
    }

    @Test func theSamePixelsGiveTheSameImage() {
        let scene = gradient()
        let first = IndexedColors.reduce(rgba: scene, width: 160, height: 120)
        let second = IndexedColors.reduce(rgba: scene, width: 160, height: 120)
        #expect(first == second)
    }

    @Test func nothingVisibleIsOneTransparentEntry() {
        let image = IndexedColors.reduce(rgba: [UInt8](repeating: 0, count: 16), width: 2, height: 2)
        #expect(image.palette == [0, 0, 0, 0])
        #expect(image.indices == [0, 0, 0, 0])
    }
}

@Suite("Indexed PNG")
struct IndexedPNGTests {
    @Test func checksumsMatchTheirSpecs() {
        #expect(IndexedPNG.adler32(Data("Wikipedia".utf8)) == 0x11E6_0398)
        #expect(IndexedPNG.crc32(Data("IEND".utf8)) == 0xAE42_6082)
    }

    @Test func itOpensAsAnOrdinaryPNGWithTheSamePixels() throws {
        let width = 37
        let height = 23
        var rgba = [UInt8](repeating: 0, count: width * height * 4)
        for pixel in 0..<width * height where !pixel.isMultiple(of: 7) {
            rgba.replaceSubrange(pixel * 4..<pixel * 4 + 4, with: [UInt8(pixel % 200), UInt8(255 - pixel % 90), 77, 255])
        }
        let image = IndexedColors.reduce(rgba: rgba, width: width, height: height)
        let png = try #require(IndexedPNG.encode(image))
        #expect(png.starts(with: [0x89, 0x50, 0x4E, 0x47]))

        // IHDR's colour type byte: 3, a palette image.
        #expect(png[25] == 3)

        let source = try #require(CGImageSourceCreateWithData(png as CFData, nil))
        let decoded = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
        #expect(decoded.width == width && decoded.height == height)

        var drawn = [UInt8](repeating: 0, count: width * height * 4)
        drawn.withUnsafeMutableBytes { buffer in
            let context = CGContext(
                data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
            )
            context?.draw(decoded, in: CGRect(x: 0, y: 0, width: width, height: height))
        }
        // Opaque and empty pixels read back exactly (premultiplying changes neither).
        let expected = image.indices.flatMap { image.palette[Int($0) * 4..<Int($0) * 4 + 4] }
        #expect(drawn == expected)
    }

    @Test func aMismatchedImageIsRefused() {
        let image = IndexedColors.Image(palette: [0, 0, 0, 0], indices: [0, 0, 0], width: 2, height: 2)
        #expect(IndexedPNG.encode(image) == nil)
    }
}
