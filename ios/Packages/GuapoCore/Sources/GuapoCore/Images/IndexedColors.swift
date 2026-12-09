import Foundation

/// Reduces a cutout to at most 256 colours, for an indexed PNG about a tenth
/// the size of the full-colour one. On real cutouts the difference doesn't
/// show even at twice the size Guapo draws them.
///
/// Median cut on a colour histogram picks the colours, a few rounds of
/// k-means settle them where the pixels are, and Floyd–Steinberg dithering
/// spreads what's left over so smooth shading doesn't band. Entry 0 is always
/// fully transparent, so the empty space around a piece costs next to nothing.
///
/// The website's `web/src/core/images/indexed-colors.ts` is a step-for-step
/// port, in the same order, so both apps make the same bytes from the same
/// pixels (`swift-parity.test.ts` checks it). Change one, change the other.
///
/// Images are RGBA, 4 bytes a pixel, rows top to bottom, alpha *not* premultiplied.
public enum IndexedColors {
    /// An image as palette indices.
    public struct Image: Equatable, Sendable {
        /// RGBA, 4 bytes an entry; entry 0 is (0, 0, 0, 0).
        public let palette: [UInt8]
        /// One palette index a pixel, rows top to bottom.
        public let indices: [UInt8]
        public let width: Int
        public let height: Int

        public var colorCount: Int { palette.count / 4 }
    }

    /// Palette entries, the transparent one included.
    static let maxColors = 256
    /// Rounds of k-means after the median cut.
    static let refinements = 3
    /// Share of each pixel's error passed on to its neighbours; a little under
    /// all of it keeps flat areas from fizzing.
    static let ditherStrength = 0.85
    /// Alpha counts this much more than a colour channel (squared distance).
    static let alphaWeight = 2.0

    public static func reduce(rgba: [UInt8], width: Int, height: Int) -> Image {
        let pixelCount = width * height
        precondition(rgba.count == pixelCount * 4, "RGBA bytes don't match the size")
        let bins = Histogram(rgba: rgba)
        guard !bins.isEmpty else {
            return Image(palette: [0, 0, 0, 0], indices: [UInt8](repeating: 0, count: pixelCount), width: width, height: height)
        }
        let boxes = medianCut(bins, into: maxColors - 1)
        var centres = boxes.map { bins.mean(of: $0) }
        for _ in 0..<refinements {
            centres = refined(centres, bins: bins)
        }
        var palette: [UInt8] = [0, 0, 0, 0]
        for centre in centres {
            for channel in 0..<4 {
                palette.append(UInt8(min(255, max(0, (centre[channel] + 0.5).rounded(.down)))))
            }
        }
        let indices = dithered(rgba: rgba, width: width, height: height, palette: palette)
        return Image(palette: palette, indices: indices, width: width, height: height)
    }

    // MARK: Histogram

    /// Visible pixels grouped by colour, 5 bits a colour channel and 4 of alpha.
    struct Histogram {
        private(set) var counts: [Int] = []
        /// Channel sums, 4 a bin.
        private(set) var sums: [Int] = []
        /// Mean colour, 4 a bin.
        private(set) var means: [Double] = []

        var count: Int { counts.count }
        var isEmpty: Bool { counts.isEmpty }

        init(rgba: [UInt8]) {
            var binOf = [Int32](repeating: -1, count: 1 << 19)
            for offset in stride(from: 0, to: rgba.count, by: 4) where rgba[offset + 3] > 0 {
                let key = Int(rgba[offset] >> 3) << 14 | Int(rgba[offset + 1] >> 3) << 9
                    | Int(rgba[offset + 2] >> 3) << 4 | Int(rgba[offset + 3] >> 4)
                var bin = Int(binOf[key])
                if bin < 0 {
                    bin = counts.count
                    binOf[key] = Int32(bin)
                    counts.append(0)
                    sums.append(contentsOf: [0, 0, 0, 0])
                }
                counts[bin] += 1
                for channel in 0..<4 {
                    sums[bin * 4 + channel] += Int(rgba[offset + channel])
                }
            }
            means = (0..<counts.count * 4).map { Double(sums[$0]) / Double(counts[$0 / 4]) }
        }

        /// The weighted mean colour of some bins.
        func mean(of bins: [Int]) -> [Double] {
            var total = [0, 0, 0, 0]
            var weight = 0
            for bin in bins {
                weight += counts[bin]
                for channel in 0..<4 {
                    total[channel] += sums[bin * 4 + channel]
                }
            }
            return total.map { Double($0) / Double(weight) }
        }
    }

    // MARK: Median cut

    private struct Box {
        var bins: [Int]
        var weight: Int
        /// Spread of the bins' means on each channel.
        var ranges: [Double]

        init(bins: [Int], histogram: Histogram) {
            self.bins = bins
            weight = bins.reduce(0) { $0 + histogram.counts[$1] }
            ranges = (0..<4).map { channel in
                var low = Double.infinity
                var high = -Double.infinity
                for bin in bins {
                    let value = histogram.means[bin * 4 + channel]
                    low = min(low, value)
                    high = max(high, value)
                }
                return high - low
            }
        }

        var widestChannel: Int {
            var widest = 0
            for channel in 1..<4 where ranges[channel] > ranges[widest] {
                widest = channel
            }
            return widest
        }

        /// Splitting the heaviest, widest box first spends colours where they show.
        var priority: Double {
            let range = ranges[widestChannel]
            return Double(weight) * range * range
        }
    }

    /// Splits the colours into up to `limit` boxes, each time halving (by
    /// pixel count) the box that matters most along its widest channel.
    private static func medianCut(_ histogram: Histogram, into limit: Int) -> [[Int]] {
        var boxes = [Box(bins: Array(0..<histogram.count), histogram: histogram)]
        while boxes.count < limit {
            var chosen = -1
            var best = -1.0
            for (index, box) in boxes.enumerated() where box.bins.count > 1 && box.priority > best {
                chosen = index
                best = box.priority
            }
            guard chosen >= 0 else { break }
            let box = boxes.remove(at: chosen)
            let channel = box.widestChannel
            let sorted = box.bins.sorted { lhs, rhs in
                let left = histogram.means[lhs * 4 + channel]
                let right = histogram.means[rhs * 4 + channel]
                return left == right ? lhs < rhs : left < right
            }
            let half = Double(box.weight) / 2
            var running = 0
            var cut = sorted.count - 1
            for (position, bin) in sorted.enumerated() {
                running += histogram.counts[bin]
                if Double(running) >= half {
                    cut = position + 1
                    break
                }
            }
            cut = min(max(cut, 1), sorted.count - 1)
            boxes.append(Box(bins: Array(sorted[..<cut]), histogram: histogram))
            boxes.append(Box(bins: Array(sorted[cut...]), histogram: histogram))
        }
        return boxes.map(\.bins)
    }

    // MARK: k-means

    /// One round: each bin joins its nearest centre, each centre moves to the
    /// mean of its bins (an empty one stays put).
    private static func refined(_ centres: [[Double]], bins: Histogram) -> [[Double]] {
        var totals = [Int](repeating: 0, count: centres.count * 4)
        var weights = [Int](repeating: 0, count: centres.count)
        for bin in 0..<bins.count {
            let nearest = nearest(to: bins.means, at: bin * 4, in: centres)
            weights[nearest] += bins.counts[bin]
            for channel in 0..<4 {
                totals[nearest * 4 + channel] += bins.sums[bin * 4 + channel]
            }
        }
        return centres.indices.map { index in
            guard weights[index] > 0 else { return centres[index] }
            return (0..<4).map { Double(totals[index * 4 + $0]) / Double(weights[index]) }
        }
    }

    private static func nearest(to values: [Double], at offset: Int, in centres: [[Double]]) -> Int {
        var best = 0
        var bestDistance = Double.infinity
        for (index, centre) in centres.enumerated() {
            let distance = squaredDistance(
                values[offset], values[offset + 1], values[offset + 2], values[offset + 3],
                centre[0], centre[1], centre[2], centre[3]
            )
            if distance < bestDistance {
                best = index
                bestDistance = distance
            }
        }
        return best
    }

    // swiftlint:disable:next function_parameter_count
    private static func squaredDistance(
        _ red: Double,
        _ green: Double,
        _ blue: Double,
        _ alpha: Double,
        _ otherRed: Double,
        _ otherGreen: Double,
        _ otherBlue: Double,
        _ otherAlpha: Double
    ) -> Double {
        let dRed = red - otherRed
        let dGreen = green - otherGreen
        let dBlue = blue - otherBlue
        let dAlpha = alpha - otherAlpha
        return dRed * dRed + dGreen * dGreen + dBlue * dBlue + alphaWeight * dAlpha * dAlpha
    }

    // MARK: Dithering

    /// Palette indices with Floyd–Steinberg error diffusion on the colour
    /// (alpha is matched, not dithered). Nearest entries are looked up per
    /// 6-bit colour cell, for the cell's centre, and remembered.
    private static func dithered(rgba: [UInt8], width: Int, height: Int, palette: [UInt8]) -> [UInt8] {
        var indices = [UInt8](repeating: 0, count: width * height)
        let entries = palette.count / 4
        let colours = palette.map(Double.init)
        var lookup = [Int16](repeating: -1, count: 1 << 22)
        // The current row's carried error and the next row's, 3 a pixel, with a pixel of padding each side.
        var current = [Double](repeating: 0, count: (width + 2) * 3)
        var next = [Double](repeating: 0, count: (width + 2) * 3)
        let toRight = 7.0 / 16
        let downLeft = 3.0 / 16
        let down = 5.0 / 16
        let downRight = 1.0 / 16

        for y in 0..<height {
            for x in 0..<width {
                let offset = (y * width + x) * 4
                let alpha = rgba[offset + 3]
                guard alpha > 0 else { continue }
                let carried = (x + 1) * 3
                let red = min(255, max(0, Double(rgba[offset]) + current[carried]))
                let green = min(255, max(0, Double(rgba[offset + 1]) + current[carried + 1]))
                let blue = min(255, max(0, Double(rgba[offset + 2]) + current[carried + 2]))
                let key = (Int(red) >> 2) << 16 | (Int(green) >> 2) << 10 | (Int(blue) >> 2) << 4 | Int(alpha >> 4)
                var entry = Int(lookup[key])
                if entry < 0 {
                    entry = nearestEntry(key: key, colours: colours, entries: entries)
                    lookup[key] = Int16(entry)
                }
                indices[y * width + x] = UInt8(entry)
                func spread(_ channel: Int, _ value: Double) {
                    let error = (value - colours[entry * 4 + channel]) * ditherStrength
                    current[carried + 3 + channel] += error * toRight
                    next[carried - 3 + channel] += error * downLeft
                    next[carried + channel] += error * down
                    next[carried + 3 + channel] += error * downRight
                }
                spread(0, red)
                spread(1, green)
                spread(2, blue)
            }
            swap(&current, &next)
            for index in next.indices {
                next[index] = 0
            }
        }
        return indices
    }

    /// The visible entry nearest a lookup cell's centre; ties go to the lower index.
    private static func nearestEntry(key: Int, colours: [Double], entries: Int) -> Int {
        let red = Double((key >> 16) & 63) * 4 + 1.5
        let green = Double((key >> 10) & 63) * 4 + 1.5
        let blue = Double((key >> 4) & 63) * 4 + 1.5
        let alpha = Double(key & 15) * 16 + 7.5
        var best = 1
        var bestDistance = Double.infinity
        for entry in 1..<entries {
            let distance = squaredDistance(
                red, green, blue, alpha,
                colours[entry * 4], colours[entry * 4 + 1], colours[entry * 4 + 2], colours[entry * 4 + 3]
            )
            if distance < bestDistance {
                best = entry
                bestDistance = distance
            }
        }
        return best
    }
}
