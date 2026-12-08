import Foundation

// The touch-up's filters and statistics. Ported line for line by
// web/src/core/images/touch-up.ts: the same operations in the same order, so
// the floating-point results match.

extension TouchUp {
    // MARK: Filters

    /// Box average over a (2·radius + 1) window along rows, then along
    /// columns; edges repeat. Both passes walk the pixels in memory order: the
    /// column pass keeps one running sum per column.
    static func box(_ values: [Double], radius: Int, width: Int, height: Int) -> [Double] {
        let span = Double(2 * radius + 1)
        var across = [Double](repeating: 0, count: values.count)
        for row in 0..<height {
            let offset = row * width
            var sum = 0.0
            for step in -radius...radius {
                sum += values[offset + clampIndex(step, width)]
            }
            across[offset] = sum / span
            for column in Swift.stride(from: 1, to: width, by: 1) {
                let added = values[offset + min(column + radius, width - 1)]
                let dropped = values[offset + max(column - radius - 1, 0)]
                sum += added - dropped
                across[offset + column] = sum / span
            }
        }
        var result = [Double](repeating: 0, count: values.count)
        var sums = [Double](repeating: 0, count: width)
        for step in -radius...radius {
            let offset = clampIndex(step, height) * width
            for column in 0..<width {
                sums[column] += across[offset + column]
            }
        }
        for column in 0..<width {
            result[column] = sums[column] / span
        }
        for row in Swift.stride(from: 1, to: height, by: 1) {
            let addedRow = min(row + radius, height - 1) * width
            let droppedRow = max(row - radius - 1, 0) * width
            let offset = row * width
            for column in 0..<width {
                let sum = sums[column] + (across[addedRow + column] - across[droppedRow + column])
                sums[column] = sum
                result[offset + column] = sum / span
            }
        }
        return result
    }

    /// A near-Gaussian blur: three box passes.
    static func blur(_ values: [Double], sigma: Double, width: Int, height: Int) -> [Double] {
        let radius = max(1, round(sigma * 0.9))
        var result = values
        for _ in 0..<3 {
            result = box(result, radius: radius, width: width, height: height)
        }
        return result
    }

    /// The piece's own average nearby: a blur that reads only the weighted
    /// pixels. Made for wide blurs, whose result changes slowly across the
    /// picture, so it's worked out on a coarse grid of block averages and
    /// spread back over the pixels smoothly (bilinear).
    static func localAverage(_ values: [Double], weights: [Double], sigma: Double, width: Int, height: Int) -> [Double] {
        let factor = max(1, Int((sigma / 6).rounded(.down)))
        let grid = Grid(width: (width + factor - 1) / factor, height: (height + factor - 1) / factor, factor: factor)
        var weighted = [Double](repeating: 0, count: grid.cells)
        var weight = [Double](repeating: 0, count: grid.cells)
        var counts = [Double](repeating: 0, count: grid.cells)
        for row in 0..<height {
            let gridRow = row / factor * grid.width
            for column in 0..<width {
                let index = row * width + column
                let cell = gridRow + column / factor
                weighted[cell] += values[index] * weights[index]
                weight[cell] += weights[index]
                counts[cell] += 1
            }
        }
        for cell in 0..<grid.cells {
            weighted[cell] /= counts[cell]
            weight[cell] /= counts[cell]
        }
        let top = blur(weighted, sigma: sigma / Double(factor), width: grid.width, height: grid.height)
        let bottom = blur(weight, sigma: sigma / Double(factor), width: grid.width, height: grid.height)
        let ratio = (0..<grid.cells).map { top[$0] / max(bottom[$0], 1e-4) }
        return grid.upsampled(ratio, width: width, height: height)
    }

    /// A coarse grid whose cells are factor × factor pixels.
    struct Grid {
        let width: Int
        let height: Int
        let factor: Int

        var cells: Int { width * height }

        /// Bilinear upsampling back to the pixels.
        func upsampled(_ values: [Double], width pixelWidth: Int, height pixelHeight: Int) -> [Double] {
            var result = [Double](repeating: 0, count: pixelWidth * pixelHeight)
            let scale = Double(factor)
            for row in 0..<pixelHeight {
                let y = (Double(row) + 0.5) / scale - 0.5
                let top = y.rounded(.down)
                let down = y - top
                let above = clampIndex(Int(top), height) * width
                let below = clampIndex(Int(top) + 1, height) * width
                for column in 0..<pixelWidth {
                    let x = (Double(column) + 0.5) / scale - 0.5
                    let left = x.rounded(.down)
                    let across = x - left
                    let leftCell = clampIndex(Int(left), width)
                    let rightCell = clampIndex(Int(left) + 1, width)
                    let upper = values[above + leftCell] * (1 - across) + values[above + rightCell] * across
                    let lower = values[below + leftCell] * (1 - across) + values[below + rightCell] * across
                    result[row * pixelWidth + column] = upper * (1 - down) + lower * down
                }
            }
            return result
        }
    }

    /// He et al.'s guided filter, guided by the image itself: smooths, but
    /// keeps strong edges.
    static func guided(_ values: [Double], radius: Int, epsilon: Double, width: Int, height: Int) -> [Double] {
        let size = max(1, radius)
        let mean = box(values, radius: size, width: width, height: height)
        let squares = box(values.map { $0 * $0 }, radius: size, width: width, height: height)
        var slope = [Double](repeating: 0, count: values.count)
        var offset = [Double](repeating: 0, count: values.count)
        for index in values.indices {
            let average = mean[index]
            let variance = squares[index] - average * average
            let gain = variance / (variance + epsilon)
            slope[index] = gain
            offset[index] = average - gain * average
        }
        let meanSlope = box(slope, radius: size, width: width, height: height)
        let meanOffset = box(offset, radius: size, width: width, height: height)
        return values.indices.map { meanSlope[$0] * values[$0] + meanOffset[$0] }
    }

    // MARK: Statistics

    /// Whether the piece is one colour, mostly: its colours stay close
    /// together and its brightness doesn't split into a light and a dark part.
    /// A white shirt is; a striped or colour-blocked one isn't.
    static func isOneTone(_ red: [Double], _ green: [Double], _ blue: [Double], samples: [Int]) -> Bool {
        var logs: [[Double]] = [[], [], []]
        var brightness: [Double] = []
        for index in samples {
            let values = [red[index], green[index], blue[index]]
            let logged = values.map { log(max($0, 1e-5)) }
            let mean = (logged[0] + logged[1] + logged[2]) / 3
            for channel in 0..<3 {
                logs[channel].append(logged[channel] - mean)
            }
            let lum = luma[0] * values[0] + luma[1] * values[1] + luma[2] * values[2]
            brightness.append(log(max(lum, 1e-5)))
        }
        let spread = logs.map(deviation).max() ?? 0
        return spread < 0.12 && otsuSeparation(brightness) < 0.9
    }

    /// Population standard deviation.
    static func deviation(_ values: [Double]) -> Double {
        var sum = 0.0
        for value in values {
            sum += value
        }
        let mean = sum / Double(values.count)
        var squares = 0.0
        for value in values {
            squares += (value - mean) * (value - mean)
        }
        return (squares / Double(values.count)).squareRoot()
    }

    /// How far apart the two halves of the values sit, split where they
    /// separate best (Otsu's method over 64 bins): the distance between their
    /// means.
    static func otsuSeparation(_ values: [Double]) -> Double {
        let bins = 64
        var lowest = Double.infinity
        var highest = -Double.infinity
        for value in values {
            lowest = min(lowest, value)
            highest = max(highest, value)
        }
        let range = highest - lowest
        guard range > 1e-9 else { return 0 }
        var counts = [Double](repeating: 0, count: bins)
        var sums = [Double](repeating: 0, count: bins)
        for value in values {
            let bin = min(bins - 1, Int(((value - lowest) / range * Double(bins)).rounded(.down)))
            counts[bin] += 1
            sums[bin] += value
        }
        var total = 0.0
        var totalSum = 0.0
        for bin in 0..<bins {
            total += counts[bin]
            totalSum += sums[bin]
        }
        var best = -1.0
        var separation = 0.0
        var lowCount = 0.0
        var lowSum = 0.0
        for split in 1..<bins {
            lowCount += counts[split - 1]
            lowSum += sums[split - 1]
            let highCount = total - lowCount
            if lowCount == 0 || highCount == 0 { continue }
            let gap = (totalSum - lowSum) / highCount - lowSum / lowCount
            let score = lowCount * highCount * gap * gap
            if score > best {
                best = score
                separation = abs(gap)
            }
        }
        return separation
    }

    static func logChroma(_ red: [Double], _ green: [Double], _ blue: [Double]) -> [[Double]] {
        let count = red.count
        var planes = [[Double]](repeating: [Double](repeating: 0, count: count), count: 3)
        for index in 0..<count {
            let logRed = log(max(red[index], 1e-5))
            let logGreen = log(max(green[index], 1e-5))
            let logBlue = log(max(blue[index], 1e-5))
            let mean = (logRed + logGreen + logBlue) / 3
            planes[0][index] = logRed - mean
            planes[1][index] = logGreen - mean
            planes[2][index] = logBlue - mean
        }
        return planes
    }

    /// Every so-many-th index, to read about `sampleSize` of them.
    static func subsample(_ indices: [Int]) -> [Int] {
        let stride = max(1, indices.count / sampleSize)
        return indices.enumerated().compactMap { position, index in position.isMultiple(of: stride) ? index : nil }
    }

    static func medianAt(_ values: [Double], _ indices: [Int]) -> Double {
        medianOf(indices.map { values[$0] })
    }

    static func medianOf(_ values: [Double]) -> Double {
        let sorted = values.sorted()
        return sorted.isEmpty ? 0 : sorted[sorted.count / 2]
    }

    // MARK: Colour

    static let luma = [0.2126, 0.7152, 0.0722]

    /// sRGB byte → linear light.
    static let linearTable: [Double] = (0..<256).map { byte in
        let value = Double(byte) / 255
        return value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
    }

    static func linear(_ rgba: [UInt8], _ index: Int) -> Double {
        linearTable[Int(rgba[index])]
    }

    /// Mean of the pixel's three channels, in linear light.
    static func pixelMean(_ rgba: [UInt8], _ index: Int) -> Double {
        (linear(rgba, index * 4) + linear(rgba, index * 4 + 1) + linear(rgba, index * 4 + 2)) / 3
    }

    static func luminance(_ red: [Double], _ green: [Double], _ blue: [Double]) -> [Double] {
        red.indices.map { luma[0] * red[$0] + luma[1] * green[$0] + luma[2] * blue[$0] }
    }

    static func toSrgb(_ linear: Double) -> Double {
        let value = clamp(linear, 0, 1)
        return value <= 0.0031308 ? value * 12.92 : 1.055 * pow(value, 1 / 2.4) - 0.055
    }

    /// Linear light → the catalog look in sRGB: highlights rolled off, a
    /// little brighter, a light S.
    static func catalogTone(_ value: Double) -> Double {
        let positive = max(value, 0)
        let rolled = positive / (1 + 0.3 * positive) * 1.3
        return clamp(0.5 + (toSrgb(rolled) - 0.5) * 1.08, 0, 1)
    }

    static func toByte(_ value: Double) -> UInt8 {
        UInt8((clamp(value, 0, 1) * 255 + 0.5).rounded(.down))
    }

    // MARK: Numbers

    static func clamp(_ value: Double, _ low: Double, _ high: Double) -> Double {
        min(max(value, low), high)
    }

    static func clampIndex(_ index: Int, _ count: Int) -> Int {
        min(max(index, 0), count - 1)
    }

    /// Rounds halves up, as the website's `Math.floor(value + 0.5)` does.
    static func round(_ value: Double) -> Int {
        Int((value + 0.5).rounded(.down))
    }
}
