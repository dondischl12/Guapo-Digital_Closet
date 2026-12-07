import CoreGraphics
import Foundation
import UIKit

/// A photo prepared for a model: upright, at most 1600 px on the long side,
/// JPEG. Small enough for the 4 MB request limit with room to spare, sharp
/// enough to read a hem. Built in memory only; never written to disk.
nonisolated struct ModelPhoto: Sendable {
    static let maxPixelSize = 1600

    let jpeg: Data
    let image: CGImage

    var aspectRatio: CGFloat {
        CGFloat(image.width) / CGFloat(max(1, image.height))
    }

    /// From a picked file (HEIC, JPEG…). Applies the EXIF orientation.
    init?(data: Data) {
        guard let image = ImageProcessing.downsample(data, maxPixelSize: Self.maxPixelSize),
              let jpeg = ImageProcessing.jpegData(image, quality: 0.8)
        else { return nil }
        self.image = image
        self.jpeg = jpeg
    }

    /// From the camera. Draws it upright first.
    init?(image source: UIImage) {
        let longest = max(source.size.width, source.size.height)
        let scale = min(1, CGFloat(Self.maxPixelSize) / max(1, longest))
        let size = CGSize(width: (source.size.width * scale).rounded(), height: (source.size.height * scale).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let upright = UIGraphicsImageRenderer(size: size, format: format).image { _ in
            source.draw(in: CGRect(origin: .zero, size: size))
        }
        guard let image = upright.cgImage, let jpeg = ImageProcessing.jpegData(image, quality: 0.8) else { return nil }
        self.image = image
        self.jpeg = jpeg
    }
}
