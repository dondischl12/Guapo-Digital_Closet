import CoreGraphics
import CoreVideo
import Foundation
import GuapoCore
import Testing
import UIKit
@testable import Guapo

/// The drawing around GuapoCore's touch-up: Core Graphics counts y upwards,
/// so these pin that pieces come out the right way up and turn the right way.
@Suite("Cutout rendering")
struct CutoutRendererTests {
    private let side = 100

    /// A white photo with a vertical bar: red at its top, black below. The
    /// mask covers the bar.
    private func barPhoto() throws -> (photo: CGImage, mask: [UInt8]) {
        var rgba = [UInt8](repeating: 255, count: side * side * 4)
        var mask = [UInt8](repeating: 0, count: side * side)
        for y in 10..<90 {
            for x in 45..<55 {
                let index = y * side + x
                let colour: [UInt8] = y < 20 ? [220, 20, 30] : [0, 0, 0]
                for channel in 0..<3 {
                    rgba[index * 4 + channel] = colour[channel]
                }
                mask[index] = 255
            }
        }
        let photo = try #require(CutoutRenderer.image(MaskedPixels(rgba: rgba, width: side, height: side)))
        return (photo, mask)
    }

    @Test func theMaskLinesUpWithThePhoto() throws {
        let (photo, mask) = try barPhoto()
        let whole = try #require(CutoutRenderer.masked(photo, mask: mask))
        let top = (15 * side + 50) * 4
        #expect(Array(whole.rgba[top..<top + 4]) == [220, 20, 30, 255])
        let outside = (5 * side + 5) * 4
        #expect(Array(whole.rgba[outside..<outside + 4]) == [255, 255, 255, 0])
    }

    @Test func anUprightCutoutIsCroppedTheRightWayUp() throws {
        let (photo, mask) = try barPhoto()
        let maskImage = try #require(CutoutRenderer.maskImage(mask, width: side, height: side))
        let crop = TouchUp.PixelRect(x: 0, y: 0, width: side, height: side)
        let cutout = try #require(CutoutRenderer.cutout(of: photo, mask: maskImage, crop: crop, degrees: 0, maxPixelSize: 1400))
        #expect(cutout.width == 10 && cutout.height == 80)
        #expect(Array(cutout.rgba[0..<4]) == [220, 20, 30, 255], "the red end stays on top")
        #expect(Array(cutout.rgba.suffix(4)) == [0, 0, 0, 255])
    }

    @Test func aQuarterTurnClockwiseStandsASidewaysPieceUp() throws {
        let (photo, mask) = try barPhoto()
        let maskImage = try #require(CutoutRenderer.maskImage(mask, width: side, height: side))
        let crop = TouchUp.PixelRect(x: 0, y: 0, width: side, height: side)
        let cutout = try #require(CutoutRenderer.cutout(of: photo, mask: maskImage, crop: crop, degrees: 0, maxPixelSize: 1400))
        let png = try #require(CutoutRenderer.image(cutout).flatMap(ImageProcessing.pngData))
        let turned = try #require(CutoutRenderer.storedCutout(png, quarterTurns: 1))
        let image = try #require(UIImage(data: turned)?.cgImage)
        #expect(image.width == 80 && image.height == 10)
        // Clockwise, the red top end swings to the right.
        let pixels = try #require(CutoutRenderer.masked(image, mask: [UInt8](repeating: 255, count: 800)))
        #expect(Array(pixels.rgba[(5 * 80 + 79) * 4..<(5 * 80 + 79) * 4 + 3]) == [220, 20, 30])
        #expect(Array(pixels.rgba[(5 * 80) * 4..<(5 * 80) * 4 + 3]) == [0, 0, 0])
        #expect(
            CutoutRenderer.storedCutout(png, quarterTurns: 4) == CutoutRenderer.storedCutout(png, quarterTurns: 0),
            "a full turn changes nothing"
        )
        let preview = CutoutRenderer.turnedPreview(UIImage(data: png) ?? UIImage(), quarterTurns: 3)
        #expect(preview.size == CGSize(width: 80, height: 10))
    }

    @Test func aStoredCutoutIsASmallPalettePNG() throws {
        // A wide, shaded strip with a fabric-like grain: far more colours than a palette holds,
        // and, like a real photo, not something plain PNG compression shrinks much.
        let width = 1500
        let height = 300
        var rgba = [UInt8](repeating: 0, count: width * height * 4)
        for y in 0..<height {
            for x in 40..<width - 40 {
                let offset = (y * width + x) * 4
                let grain = fabricGrain(x: x, y: y)
                rgba.replaceSubrange(offset..<offset + 4, with: [
                    UInt8(x * 200 / width + grain), UInt8(y * 200 / height + grain), UInt8(100 + grain), 255,
                ])
            }
        }
        let full = try #require(CutoutRenderer.image(MaskedPixels(rgba: rgba, width: width, height: height)))
        let png = try #require(ImageProcessing.pngData(full))
        let stored = try #require(CutoutRenderer.storedCutout(png, quarterTurns: 0))
        // IHDR's colour type byte: 3, a palette image.
        #expect(stored[25] == 3)
        #expect(stored.count * 4 < png.count)
        let image = try #require(UIImage(data: stored)?.cgImage)
        #expect(image.width == CutoutRenderer.storedMaxPixels && image.height == 205)
        // The see-through margin stays see-through.
        let pixels = try #require(CutoutRenderer.turnedPixels(stored, quarterTurns: 0, maxPixelSize: 2000))
        #expect(pixels.rgba[3] == 0)
        #expect(pixels.rgba[(100 * pixels.width + 500) * 4 + 3] == 255)
    }

    @Test func aPositiveAngleTurnsClockwise() throws {
        let (photo, mask) = try barPhoto()
        let maskImage = try #require(CutoutRenderer.maskImage(mask, width: side, height: side))
        let crop = TouchUp.PixelRect(x: 0, y: 0, width: side, height: side)
        let turned = try #require(CutoutRenderer.cutout(of: photo, mask: maskImage, crop: crop, degrees: 20, maxPixelSize: 1400))
        // Clockwise, a bar's top end swings right and its bottom end left.
        let middleColumn = { (rows: Range<Int>) -> Double in
            var sum = 0.0
            var count = 0.0
            for y in rows {
                for x in 0..<turned.width where turned.rgba[(y * turned.width + x) * 4 + 3] > 127 {
                    sum += Double(x)
                    count += 1
                }
            }
            return sum / max(count, 1)
        }
        let quarter = turned.height / 4
        #expect(middleColumn(0..<quarter) > middleColumn((turned.height - quarter)..<turned.height) + 10)
    }

    @Test func aLeaningPieceIsStraightenedAndTouchedUp() throws {
        // A tee shape turned 8° clockwise on a warm white wall.
        var rgba = [UInt8](repeating: 0, count: 240 * 200 * 4)
        var mask = [UInt8](repeating: 0, count: 240 * 200)
        let radians = 8.0 * .pi / 180
        for y in 0..<200 {
            for x in 0..<240 {
                let (offsetX, offsetY) = (Double(x) - 120, Double(y) - 100)
                let across = offsetX * cos(radians) + offsetY * sin(radians)
                let down = -offsetX * sin(radians) + offsetY * cos(radians)
                let isTee = (abs(across) <= 40 && down >= -60 && down <= 70) || (abs(across) <= 85 && down >= -60 && down <= -25)
                let colour: [UInt8] = isTee ? [60, 80, 140] : [238, 230, 214]
                for channel in 0..<3 {
                    rgba[(y * 240 + x) * 4 + channel] = colour[channel]
                }
                mask[y * 240 + x] = isTee ? 255 : 0
            }
        }
        let photo = try #require(CutoutRenderer.image(MaskedPixels(rgba: rgba, width: 240, height: 200)))
        let catalog = try #require(SubjectLifter.catalogCutout(photo, mask: mask))
        #expect(abs(catalog.angle + 8) <= 1, "turned back about 8° anticlockwise")
        #expect(catalog.plain.width > catalog.touchedUp.width, "upright, the tee needs less room")
    }

    @Test func visionMasksAreReadRowByRow() throws {
        var buffer: CVPixelBuffer?
        CVPixelBufferCreate(nil, 3, 2, kCVPixelFormatType_OneComponent32Float, nil, &buffer)
        let mask = try #require(buffer)
        CVPixelBufferLockBaseAddress(mask, [])
        let base = try #require(CVPixelBufferGetBaseAddress(mask))
        let rowBytes = CVPixelBufferGetBytesPerRow(mask)
        let values: [[Float32]] = [[0, 0.5, 1], [1, 0.25, 0]]
        for (row, rowValues) in values.enumerated() {
            for (column, value) in rowValues.enumerated() {
                base.storeBytes(of: value, toByteOffset: row * rowBytes + column * 4, as: Float32.self)
            }
        }
        CVPixelBufferUnlockBaseAddress(mask, [])
        #expect(SubjectLifter.maskBytes(mask, width: 3, height: 2) == [0, 128, 255, 255, 64, 0])
    }
}
