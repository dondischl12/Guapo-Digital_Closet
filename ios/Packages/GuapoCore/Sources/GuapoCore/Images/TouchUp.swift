import Foundation

/// The catalog touch-up: makes a cutout look like a product shot. Free and
/// on-device: plain arithmetic on pixels, no model and no network.
///
/// The website's `web/src/core/images/touch-up.ts` is a step-for-step port,
/// in the same order, so both apps make the same picture from the same pixels
/// (`swift-parity.test.ts` checks it). Change one, change the other.
///
/// Every image here is RGBA, 4 bytes a pixel, rows top to bottom, with the
/// alpha *not* premultiplied. The alpha is the cutout's mask; the colour
/// under it is the photo's, background included.
public enum TouchUp {
    /// Colour and brightness corrections read off the photo's background.
    public struct Backdrop: Hashable, Sendable {
        /// Per-channel gains that turn the wall or sheet neutral.
        public var redGain: Double
        public var greenGain: Double
        public var blueGain: Double
        /// Brightness gain that makes the background a clean, bright white.
        public var exposure: Double

        public static let neutral = Backdrop(redGain: 1, greenGain: 1, blueGain: 1, exposure: 1)

        public init(redGain: Double, greenGain: Double, blueGain: Double, exposure: Double) {
            self.redGain = redGain
            self.greenGain = greenGain
            self.blueGain = blueGain
            self.exposure = exposure
        }

        var gains: [Double] { [redGain, greenGain, blueGain] }
    }

    /// A pixel rectangle.
    public struct PixelRect: Hashable, Sendable {
        public var x: Int
        public var y: Int
        public var width: Int
        public var height: Int

        public init(x: Int, y: Int, width: Int, height: Int) {
            self.x = x
            self.y = y
            self.width = width
            self.height = height
        }
    }

    /// A pixel counts as background below this mask value, and as the piece above the next.
    static let backgroundBelow = 0.05
    static let pieceAbove = 0.5
    /// Pieces with fewer pixels than this are left as they are.
    static let minPixels = 64
    /// Medians and other statistics read at most about this many pixels.
    static let sampleSize = 40000
    /// A background whose brightest channel is more than this times its dimmest is coloured, not a tinted white.
    static let maxBackdropCast = 1.35
    /// The background ends up at this linear brightness (about 92% in sRGB).
    static let backdropTarget = 0.8
    static let maxTiltDegrees = 12.0
    static let tiltStepDegrees = 0.5
    /// Straightening reads the mask at about this size.
    static let tiltSide = 192.0
    /// A piece less of a mirror image than this at its best angle isn't straightened.
    static let minSymmetry = 0.8
    /// Turning must improve the mirror match by at least this much.
    static let minTiltGain = 0.003
    /// A piece covering more of a photo edge than this runs off the photo.
    static let maxEdgeShare = 0.02

    // MARK: Background

    /// Reads the white balance and exposure off the background: the photo's
    /// pixels outside the mask. The brighter half of them is the wall or sheet
    /// in the light. A coloured background (a wooden floor, a red couch) says
    /// nothing about the light, so it changes nothing.
    public static func measureBackdrop(rgba: [UInt8], width: Int, height: Int) -> Backdrop {
        let count = width * height
        checkSize(rgba, count)
        let isBackground = { (index: Int) in Double(rgba[index * 4 + 3]) / 255 < backgroundBelow }
        var backgroundCount = 0
        for index in 0..<count where isBackground(index) {
            backgroundCount += 1
        }
        guard backgroundCount >= max(minPixels, count / 50) else { return .neutral }

        let stride = max(1, backgroundCount / sampleSize)
        var means: [Double] = []
        var seen = 0
        for index in 0..<count where isBackground(index) {
            if seen.isMultiple(of: stride) { means.append(pixelMean(rgba, index)) }
            seen += 1
        }
        let median = medianOf(means)

        var sums = [0.0, 0.0, 0.0]
        var brightCount = 0
        for index in 0..<count where isBackground(index) && pixelMean(rgba, index) >= median {
            for channel in 0..<3 {
                sums[channel] += linear(rgba, index * 4 + channel)
            }
            brightCount += 1
        }
        let reference = sums.map { $0 / Double(max(brightCount, 1)) }
        let (red, green, blue) = (reference[0], reference[1], reference[2])
        let lowest = min(red, green, blue)
        guard lowest > 1e-4 else { return .neutral }
        let level = (red + green + blue) / 3
        guard max(red, green, blue) / lowest <= maxBackdropCast else { return .neutral }
        return Backdrop(
            redGain: level / red,
            greenGain: level / green,
            blueGain: level / blue,
            exposure: level > 0.08 ? clamp(backdropTarget / level, 0.8, 2.2) : 1
        )
    }

    // MARK: Touch-up

    /// The touched-up picture, same size, alpha unchanged:
    /// 1. white balance and exposure from the background;
    /// 2. even light: the piece's brightness evened out across it;
    /// 3. one-colour pieces only: a colour cast drifting across it evened out;
    /// 4. wrinkles flattened: shading smoothed, but seams, buttons, the outline
    ///    and the weave kept;
    /// 5. a bright catalog tone curve, a light contrast and vibrance lift, and
    ///    a touch of sharpening.
    /// Each step is weighted by the mask, so the background changes only with
    /// the global white balance and tone.
    public static func apply(rgba: [UInt8], width: Int, height: Int, backdrop: Backdrop) -> [UInt8] {
        let count = width * height
        checkSize(rgba, count)
        var alpha = [Double](repeating: 0, count: count)
        var inside = [Double](repeating: 0, count: count)
        var insideIndices: [Int] = []
        for index in 0..<count {
            let value = Double(rgba[index * 4 + 3]) / 255
            alpha[index] = value
            if value > pieceAbove {
                inside[index] = 1
                insideIndices.append(index)
            }
        }
        guard insideIndices.count >= minPixels else { return rgba }
        var picture = Picture(
            width: width,
            height: height,
            alpha: alpha,
            inside: inside,
            samples: subsample(insideIndices),
            channels: linearChannels(rgba, count: count, backdrop: backdrop)
        )
        picture.evenLight()
        if picture.isOneTone { picture.evenColour() }
        picture.flattenWrinkles()
        return picture.finished(rgba)
    }

    /// 1. Linear light, white-balanced and exposed.
    static func linearChannels(_ rgba: [UInt8], count: Int, backdrop: Backdrop) -> [[Double]] {
        backdrop.gains.enumerated().map { channel, channelGain in
            let gain = channelGain * backdrop.exposure
            var plane = [Double](repeating: 0, count: count)
            for index in 0..<count {
                plane[index] = linear(rgba, index * 4 + channel) * gain
            }
            return plane
        }
    }

    /// The picture in linear light, one plane a channel, while it's touched up.
    struct Picture {
        let width: Int
        let height: Int
        let alpha: [Double]
        let inside: [Double]
        let samples: [Int]
        var channels: [[Double]]
        let isOneTone: Bool

        init(width: Int, height: Int, alpha: [Double], inside: [Double], samples: [Int], channels: [[Double]]) {
            self.width = width
            self.height = height
            self.alpha = alpha
            self.inside = inside
            self.samples = samples
            self.channels = channels
            isOneTone = TouchUp.isOneTone(channels[0], channels[1], channels[2], samples: samples)
        }

        var side: Double { Double(max(width, height)) }
        var count: Int { width * height }

        /// 2. Even light.
        mutating func evenLight() {
            let brightness = luminance(channels[0], channels[1], channels[2])
            let local = localAverage(brightness, weights: inside, sigma: side / 8, width: width, height: height)
            let median = medianAt(brightness, samples)
            let strength = isOneTone ? 0.85 : 0.35
            for index in 0..<count {
                let ratio = median / max(local[index], 1e-4)
                let factor = clamp(pow(ratio, strength), 0.5, 2)
                scalePixel(index, by: 1 + (factor - 1) * alpha[index])
            }
        }

        /// 3. Even colour, for one-colour pieces.
        mutating func evenColour() {
            let chroma = logChroma(channels[0], channels[1], channels[2])
            for (channel, plane) in chroma.enumerated() {
                let localChroma = localAverage(plane, weights: inside, sigma: side / 24, width: width, height: height)
                let medianChroma = medianAt(plane, samples)
                for index in 0..<count {
                    let drift = localChroma[index] - medianChroma
                    channels[channel][index] *= exp(-drift * alpha[index])
                }
            }
        }

        /// 4. Wrinkles: smooth the shading (log brightness) with an
        /// edge-keeping filter, then put the fine weave back.
        mutating func flattenWrinkles() {
            var logBrightness = luminance(channels[0], channels[1], channels[2])
            for index in 0..<count {
                logBrightness[index] = log(max(logBrightness[index], 1e-5))
            }
            let rough = guided(logBrightness, radius: round(side / 40), epsilon: 0.18 * 0.18, width: width, height: height)
            let smooth = guided(rough, radius: round(side / 80), epsilon: 0.12 * 0.12, width: width, height: height)
            let fine = blur(logBrightness, sigma: 1, width: width, height: height)
            let amount = isOneTone ? 0.9 : 0.5
            for index in 0..<count {
                let current = logBrightness[index]
                let weave = current - fine[index]
                let target = smooth[index] + 0.35 * weave
                let change = (target - current) * amount * alpha[index]
                scalePixel(index, by: exp(change))
            }
        }

        /// 5. Catalog tone, vibrance (dull colours lifted more than bright
        /// ones, on the piece only), then a touch of sharpening that skips the
        /// faintest detail (noise). The original's alpha is kept.
        func finished(_ rgba: [UInt8]) -> [UInt8] {
            var red = channels[0]
            var green = channels[1]
            var blue = channels[2]
            for index in 0..<count {
                let toneRed = catalogTone(red[index])
                let toneGreen = catalogTone(green[index])
                let toneBlue = catalogTone(blue[index])
                let grey = (toneRed + toneGreen + toneBlue) / 3
                let saturation = max(toneRed, toneGreen, toneBlue) - min(toneRed, toneGreen, toneBlue)
                let lift = 1 + 0.45 * (1 - clamp(saturation * 2, 0, 1)) * alpha[index]
                red[index] = grey + (toneRed - grey) * lift
                green[index] = grey + (toneGreen - grey) * lift
                blue[index] = grey + (toneBlue - grey) * lift
            }
            let shown = luminance(red, green, blue)
            let softened = blur(shown, sigma: 1, width: width, height: height)
            var result = rgba
            for index in 0..<count {
                let detail = shown[index] - softened[index]
                let added = abs(detail) > 1.0 / 255 ? 0.45 * detail * alpha[index] : 0
                result[index * 4] = toByte(red[index] + added)
                result[index * 4 + 1] = toByte(green[index] + added)
                result[index * 4 + 2] = toByte(blue[index] + added)
            }
            return result
        }

        private mutating func scalePixel(_ index: Int, by factor: Double) {
            for channel in 0..<3 {
                channels[channel][index] *= factor
            }
        }
    }

    // MARK: Straightening

    /// Degrees to turn the piece clockwise so it stands straight, or 0.
    /// Clothes are near mirror images of themselves left to right: the angle
    /// (up to about 12° either way) at which the mask best matches its own
    /// mirror image is the one where the piece is upright. Scores are averaged
    /// with their neighbours' so one lucky angle can't win. A piece that isn't
    /// symmetric at any angle (a shoe from the side, a bag with its strap off
    /// to one side) stays as shot.
    public static func levelAngle(rgba: [UInt8], width: Int, height: Int) -> Double {
        checkSize(rgba, width * height)
        let shape = TiltMask(rgba: rgba, width: width, height: height)
        let steps = Int((maxTiltDegrees / tiltStepDegrees).rounded())
        let scores = (-steps...steps).map { shape.symmetry(degrees: Double($0) * tiltStepDegrees) }
        let smoothed = { (step: Int) -> Double in
            let index = step + steps
            return (scores[index - 1] + scores[index] + scores[index + 1]) / 3
        }
        // From upright outwards, so a tie keeps the smaller turn.
        let level = smoothed(0)
        var best = level
        var bestStep = 0
        for step in Swift.stride(from: 1, to: steps, by: 1) {
            for signed in [step, -step] {
                let score = smoothed(signed)
                if score > best {
                    best = score
                    bestStep = signed
                }
            }
        }
        return best >= minSymmetry && best - level >= minTiltGain ? Double(bestStep) * tiltStepDegrees : 0
    }

    /// Whether the piece runs off the photo: more than 2% of the pixels along
    /// one of its edges are the piece. Straightening such a piece would tilt
    /// the straight line where the photo cut it off, so it's left as shot.
    public static func runsOffPhoto(rgba: [UInt8], width: Int, height: Int) -> Bool {
        checkSize(rgba, width * height)
        let isPiece = { (column: Int, row: Int) in rgba[(row * width + column) * 4 + 3] > 127 }
        let edges: [(Int, (Int) -> Bool)] = [
            (width, { isPiece($0, 0) }),
            (width, { isPiece($0, height - 1) }),
            (height, { isPiece(0, $0) }),
            (height, { isPiece(width - 1, $0) }),
        ]
        return edges.contains { length, onEdge in
            let count = (0..<length).count(where: onEdge)
            return Double(count) > Double(length) * maxEdgeShare
        }
    }

    /// The mask, on or off, at most `tiltSide` pixels on its long side.
    struct TiltMask {
        let isOn: [Bool]
        let width: Int
        let height: Int

        init(rgba: [UInt8], width sourceWidth: Int, height sourceHeight: Int) {
            let scale = min(1, tiltSide / Double(max(sourceWidth, sourceHeight, 1)))
            width = max(1, round(Double(sourceWidth) * scale))
            height = max(1, round(Double(sourceHeight) * scale))
            var isOn = [Bool](repeating: false, count: width * height)
            for row in 0..<height {
                let sourceRow = min(sourceHeight - 1, Int(((Double(row) + 0.5) / scale).rounded(.down)))
                for column in 0..<width {
                    let sourceColumn = min(sourceWidth - 1, Int(((Double(column) + 0.5) / scale).rounded(.down)))
                    isOn[row * width + column] = rgba[(sourceRow * sourceWidth + sourceColumn) * 4 + 3] > 127
                }
            }
            self.isOn = isOn
        }

        /// How much of the mask, turned clockwise by the angle, lands on
        /// itself when mirrored about its own centre column: 1 is a perfect
        /// mirror image.
        func symmetry(degrees: Double) -> Double {
            let side = Int(Double(width * width + height * height).squareRoot().rounded(.up))
            var turned = [Bool](repeating: false, count: side * side)
            let radians = degrees * Double.pi / 180
            let cosine = cos(radians)
            let sine = sin(radians)
            let center = Double(side - 1) / 2
            let centerX = Double(width - 1) / 2
            let centerY = Double(height - 1) / 2
            var count = 0
            var columnSum = 0
            for row in 0..<side {
                let offsetY = Double(row) - center
                for column in 0..<side {
                    let offsetX = Double(column) - center
                    let sourceX = Int((centerX + offsetX * cosine + offsetY * sine + 0.5).rounded(.down))
                    let sourceY = Int((centerY - offsetX * sine + offsetY * cosine + 0.5).rounded(.down))
                    guard sourceX >= 0, sourceY >= 0, sourceX < width, sourceY < height, isOn[sourceY * width + sourceX] else { continue }
                    turned[row * side + column] = true
                    count += 1
                    columnSum += column
                }
            }
            guard count > 0 else { return 0 }
            let centroid = Double(columnSum) / Double(count)
            var overlap = 0
            for row in 0..<side {
                for column in 0..<side where turned[row * side + column] {
                    let mirrored = Int((2 * centroid - Double(column) + 0.5).rounded(.down))
                    if mirrored >= 0, mirrored < side, turned[row * side + mirrored] { overlap += 1 }
                }
            }
            return Double(overlap) / Double(count)
        }
    }

    // MARK: Cropping

    /// The smallest rectangle holding every pixel whose alpha is above the threshold, or nil.
    public static func opaqueBounds(rgba: [UInt8], width: Int, height: Int, threshold: UInt8 = 12) -> PixelRect? {
        checkSize(rgba, width * height)
        var minX = width
        var minY = height
        var maxX = -1
        var maxY = -1
        for row in 0..<height {
            for column in 0..<width where rgba[(row * width + column) * 4 + 3] > threshold {
                minX = min(minX, column)
                maxX = max(maxX, column)
                minY = min(minY, row)
                maxY = max(maxY, row)
            }
        }
        guard maxX >= 0 else { return nil }
        return PixelRect(x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1)
    }

    /// The pixels inside the rectangle, which must lie within the image.
    public static func cropped(rgba: [UInt8], width: Int, height: Int, to rect: PixelRect) -> [UInt8] {
        checkSize(rgba, width * height)
        precondition(
            rect.x >= 0 && rect.y >= 0 && rect.width > 0 && rect.height > 0
                && rect.x + rect.width <= width && rect.y + rect.height <= height,
            "The crop doesn't fit inside the image."
        )
        var result: [UInt8] = []
        result.reserveCapacity(rect.width * rect.height * 4)
        for row in rect.y..<(rect.y + rect.height) {
            let start = (row * width + rect.x) * 4
            result.append(contentsOf: rgba[start..<(start + rect.width * 4)])
        }
        return result
    }

    static func checkSize(_ rgba: [UInt8], _ count: Int) {
        precondition(rgba.count == count * 4, "The pixels don't match the size.")
    }
}
