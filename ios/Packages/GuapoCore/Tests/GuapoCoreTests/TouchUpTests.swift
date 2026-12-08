import Foundation
import Testing
@testable import GuapoCore

// Mirrored by web/src/core/images/touch-up.test.ts. Exact numbers are pinned
// by the website's Swift parity test; these pin what the touch-up is for.

private typealias Colour = [Int]

/// A photo: the background colour everywhere, the piece (opaque) wherever `piece` gives a colour.
private func photo(_ width: Int, _ height: Int, background: Colour, piece: (Int, Int) -> Colour?) -> [UInt8] {
    var rgba = [UInt8](repeating: 0, count: width * height * 4)
    for y in 0..<height {
        for x in 0..<width {
            let colour = piece(x, y)
            let pixel = (colour ?? background) + [colour == nil ? 0 : 255]
            for channel in 0..<4 {
                rgba[(y * width + x) * 4 + channel] = UInt8(pixel[channel])
            }
        }
    }
    return rgba
}

/// A centred block taking the middle half of the photo each way.
private func middle(_ width: Int, _ height: Int, _ colour: @escaping (Int, Int) -> Colour) -> (Int, Int) -> Colour? {
    { x, y in
        let inside = Double(x) >= Double(width) / 4 && Double(x) < Double(width * 3) / 4
            && Double(y) >= Double(height) / 4 && Double(y) < Double(height * 3) / 4
        return inside ? colour(x, y) : nil
    }
}

/// A T-shirt outline (body and sleeves), turned clockwise by `degrees` about the centre.
private func shirt(_ width: Int, _ height: Int, degrees: Double) -> (Int, Int) -> Colour? {
    let radians = degrees * Double.pi / 180
    return { x, y in
        let (offsetX, offsetY) = (Double(x) - Double(width) / 2, Double(y) - Double(height) / 2)
        // Undo the turn to test the upright outline.
        let across = offsetX * cos(radians) + offsetY * sin(radians)
        let down = -offsetX * sin(radians) + offsetY * cos(radians)
        let (wide, tall) = (Double(width), Double(height))
        let body = abs(across) <= wide * 0.2 && down >= -tall * 0.3 && down <= tall * 0.35
        let sleeves = abs(across) <= wide * 0.4 && down >= -tall * 0.3 && down <= -tall * 0.1
        return body || sleeves ? [90, 110, 160] : nil
    }
}

private func linear(_ byte: Int) -> Double {
    let value = Double(byte) / 255
    return value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
}

/// Mean of one channel over the pixels the test picks.
private func meanOf(_ rgba: [UInt8], width: Int, channel: Int, picks: (Int, Int) -> Bool) -> Double {
    var sum = 0.0
    var count = 0.0
    for index in 0..<(rgba.count / 4) where picks(index % width, index / width) {
        sum += Double(rgba[index * 4 + channel])
        count += 1
    }
    return sum / count
}

private func leftStrip(_ x: Int, _ y: Int) -> Bool { x >= 26 && x < 34 && y >= 20 && y < 52 }
private func rightStrip(_ x: Int, _ y: Int) -> Bool { x >= 62 && x < 70 && y >= 20 && y < 52 }

@Suite("Touch-up: the background")
struct TouchUpBackdropTests {
    @Test func readsATintedWhiteWallAsTheLightToCorrect() {
        let wall = [240, 232, 218]
        let rgba = photo(80, 60, background: wall, piece: middle(80, 60) { _, _ in [128, 128, 128] })
        let backdrop = TouchUp.measureBackdrop(rgba: rgba, width: 80, height: 60)
        let corrected = zip(wall, backdrop.gains).map { linear($0) * $1 }
        #expect(abs(corrected[0] - corrected[1]) < 1e-9)
        #expect(abs(corrected[1] - corrected[2]) < 1e-9)
        let level = (linear(240) + linear(232) + linear(218)) / 3
        #expect(abs(backdrop.exposure - 0.8 / level) < 1e-9)
    }

    @Test func leavesAColouredFloorAlone() {
        let rgba = photo(80, 60, background: [150, 96, 52], piece: middle(80, 60) { _, _ in [128, 128, 128] })
        #expect(TouchUp.measureBackdrop(rgba: rgba, width: 80, height: 60) == .neutral)
    }

    @Test func changesNothingWithNoBackgroundToRead() {
        let rgba = photo(40, 30, background: [0, 0, 0]) { _, _ in [200, 180, 160] }
        #expect(TouchUp.measureBackdrop(rgba: rgba, width: 40, height: 30) == .neutral)
    }
}

@Suite("Touch-up: the piece")
struct TouchUpPieceTests {
    @Test func keepsTheSizeAndTheMask() {
        let rgba = photo(64, 48, background: [235, 232, 225], piece: middle(64, 48) { x, _ in [60 + x, 90, 140] })
        let backdrop = TouchUp.measureBackdrop(rgba: rgba, width: 64, height: 48)
        let result = TouchUp.apply(rgba: rgba, width: 64, height: 48, backdrop: backdrop)
        #expect(result.count == rgba.count)
        #expect(stride(from: 3, to: rgba.count, by: 4).allSatisfy { result[$0] == rgba[$0] })
    }

    @Test func leavesAPieceTooSmallToReadAsItIs() {
        let rgba = photo(40, 40, background: [230, 230, 230]) { x, y in x < 7 && y < 7 ? [10, 200, 30] : nil }
        #expect(TouchUp.apply(rgba: rgba, width: 40, height: 40, backdrop: .neutral) == rgba)
    }

    @Test func evensOutAPieceLitFromOneSide() {
        // About three times brighter on the left, in linear light.
        let light = { (x: Int, _: Int) -> Colour in
            let shade = 200 - Int((Double(x - 24) / 48 * 80).rounded())
            return [Int((Double(shade) * 0.55).rounded()), Int((Double(shade) * 0.7).rounded()), shade]
        }
        let rgba = photo(96, 72, background: [236, 236, 236], piece: middle(96, 72, light))
        let result = TouchUp.apply(rgba: rgba, width: 96, height: 72, backdrop: .neutral)
        let ratio = { (pixels: [UInt8]) in
            meanOf(pixels, width: 96, channel: 2, picks: leftStrip) / meanOf(pixels, width: 96, channel: 2, picks: rightStrip)
        }
        #expect(ratio(rgba) > 1.4)
        #expect(ratio(result) < 1 + (ratio(rgba) - 1) / 2)
    }

    @Test func evensOutAColourCastDriftingAcrossAOneColourPiece() {
        // Blue-grey on the left, drifting pink to the right.
        let drift = { (x: Int, _: Int) -> Colour in
            let pink = Int((Double(x - 24) / 48 * 26).rounded())
            return [130 + pink, 140, 165 - pink]
        }
        let rgba = photo(96, 72, background: [236, 236, 236], piece: middle(96, 72, drift))
        let result = TouchUp.apply(rgba: rgba, width: 96, height: 72, backdrop: .neutral)
        let tint = { (pixels: [UInt8], picks: (Int, Int) -> Bool) in
            meanOf(pixels, width: 96, channel: 0, picks: picks) - meanOf(pixels, width: 96, channel: 2, picks: picks)
        }
        let before = tint(rgba, rightStrip) - tint(rgba, leftStrip)
        let after = tint(result, rightStrip) - tint(result, leftStrip)
        #expect(before > 30)
        #expect(abs(after) < before / 2)
    }
}

@Suite("Touch-up: straightening")
struct TouchUpStraighteningTests {
    private func angle(ofShirtTurned degrees: Double) -> Double {
        let rgba = photo(160, 140, background: [235, 235, 235], piece: shirt(160, 140, degrees: degrees))
        return TouchUp.levelAngle(rgba: rgba, width: 160, height: 140)
    }

    @Test func leavesAnUprightPieceUpright() {
        #expect(angle(ofShirtTurned: 0) == 0)
    }

    @Test func turnsALeaningPieceBack() {
        #expect(abs(angle(ofShirtTurned: 7) + 7) <= 1)
        #expect(abs(angle(ofShirtTurned: -4) - 4) <= 1)
    }

    @Test func leavesALopsidedPieceAsShot() {
        let boot = photo(160, 140, background: [235, 235, 235]) { x, y in
            (x >= 30 && x < 70 && y >= 20 && y < 120) || (x >= 30 && x < 140 && y >= 90 && y < 120) ? [80, 60, 40] : nil
        }
        #expect(TouchUp.levelAngle(rgba: boot, width: 160, height: 140) == 0)
    }

    @Test func knowsWhenAPieceRunsOffThePhoto() {
        let centred = photo(60, 40, background: [235, 235, 235], piece: middle(60, 40) { _, _ in [90, 90, 90] })
        #expect(!TouchUp.runsOffPhoto(rgba: centred, width: 60, height: 40))
        let cut = photo(60, 40, background: [235, 235, 235]) { x, y in x < 20 && y > 10 && y < 30 ? [90, 90, 90] : nil }
        #expect(TouchUp.runsOffPhoto(rgba: cut, width: 60, height: 40))
    }
}

@Suite("Touch-up: cropping")
struct TouchUpCroppingTests {
    @Test func findsThePiecesBoundsAndCropsToThem() throws {
        let rgba = photo(50, 40, background: [235, 235, 235]) { x, y in
            x >= 10 && x < 30 && y >= 5 && y < 25 ? [x, y, 0] : nil
        }
        let bounds = try #require(TouchUp.opaqueBounds(rgba: rgba, width: 50, height: 40))
        #expect(bounds == TouchUp.PixelRect(x: 10, y: 5, width: 20, height: 20))
        let crop = TouchUp.cropped(rgba: rgba, width: 50, height: 40, to: bounds)
        #expect(crop.count == 20 * 20 * 4)
        #expect(Array(crop.prefix(4)) == [10, 5, 0, 255])
        #expect(Array(crop.suffix(4)) == [29, 24, 0, 255])
    }

    @Test func ignoresFaintAlphaAndFindsNothingInAnEmptyPicture() {
        var rgba = [UInt8](repeating: 0, count: 10 * 10 * 4)
        rgba[(5 * 10 + 5) * 4 + 3] = 12
        #expect(TouchUp.opaqueBounds(rgba: rgba, width: 10, height: 10) == nil)
        rgba[(5 * 10 + 5) * 4 + 3] = 13
        #expect(TouchUp.opaqueBounds(rgba: rgba, width: 10, height: 10) == TouchUp.PixelRect(x: 5, y: 5, width: 1, height: 1))
    }
}
