import CoreImage
import Foundation
import OSLog
import UIKit
import Vision

/// The result of lifting a garment off its background on-device.
nonisolated struct LiftedSubject: Sendable {
    /// Upright, ≤2048 px JPEG: kept as `original.jpg` for v1/v2 features.
    let originalJPEG: Data
    /// Transparent PNG cropped to the garment: what the app draws everywhere.
    let cutoutPNG: Data
    /// Cutout flattened on white, ≤768 px: what the tagger sees. Small enough
    /// to keep the Edge Function request well under its limit.
    let taggingJPEG: Data
    let preview: UIImage
    /// Separate foreground objects Vision found. Two usually means a pair of shoes.
    let instanceCount: Int
    /// Width ÷ height of the cutout.
    let aspectRatio: Double
    /// False when Vision found no subject (or isn't available, as in some
    /// Simulators): the whole photo is used as is.
    let wasLifted: Bool
    let elapsed: Duration
}

nonisolated enum SubjectLiftError: LocalizedError {
    case unreadableImage
    case encodingFailed

    var errorDescription: String? {
        switch self {
        case .unreadableImage: "That photo couldn't be read. Try another one."
        case .encodingFailed: "That photo couldn't be prepared. Try another one."
        }
    }
}

/// Background removal with Vision's foreground instance mask (the same model
/// as "lift subject" in Photos). Runs entirely on-device and costs nothing.
nonisolated enum SubjectLifter {
    static let originalMaxPixels = 2048
    static let cutoutMaxPixels = 1400
    static let taggingMaxPixels = 768

    private static let ciContext = CIContext(options: [.cacheIntermediates: false])

    /// - Parameter imageData: Camera or library data in any format ImageIO reads (HEIC, JPEG, PNG…).
    @concurrent
    static func lift(_ imageData: Data) async throws -> LiftedSubject {
        let clock = ContinuousClock()
        let start = clock.now

        guard let base = ImageProcessing.downsample(imageData, maxPixelSize: originalMaxPixels) else {
            throw SubjectLiftError.unreadableImage
        }
        guard let originalJPEG = ImageProcessing.jpegData(base, quality: 0.85) else {
            throw SubjectLiftError.encodingFailed
        }
        try Task.checkCancellation()

        var cutout: CGImage?
        var instanceCount = 0
        do {
            let handler = ImageRequestHandler(base)
            if let observation = try await handler.perform(GenerateForegroundInstanceMaskRequest()),
               !observation.allInstances.isEmpty
            {
                instanceCount = observation.allInstances.count
                let buffer = try observation.generateMaskedImage(
                    for: observation.allInstances,
                    imageFrom: handler,
                    croppedToInstancesExtent: true
                )
                let image = CIImage(cvPixelBuffer: buffer)
                cutout = ciContext.createCGImage(
                    image,
                    from: image.extent,
                    format: .RGBA8,
                    colorSpace: CGColorSpace(name: CGColorSpace.sRGB)
                )
            }
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            // Vision's model is unavailable on some Simulators and very old
            // devices. The photo still works, just without the cutout.
            Log.capture.notice("Subject lift unavailable: \(error.localizedDescription, privacy: .public)")
        }
        try Task.checkCancellation()

        let wasLifted = cutout != nil
        let subject = cutout.flatMap { ImageProcessing.scaled($0, maxPixelSize: cutoutMaxPixels) }
            ?? ImageProcessing.scaled(base, maxPixelSize: cutoutMaxPixels)
            ?? base
        guard let cutoutPNG = ImageProcessing.pngData(subject),
              let flattened = ImageProcessing.flattenedOnWhite(subject, maxPixelSize: taggingMaxPixels),
              let taggingJPEG = ImageProcessing.jpegData(flattened, quality: 0.8)
        else {
            throw SubjectLiftError.encodingFailed
        }

        let elapsed = clock.now - start
        let duration = elapsed.formatted(.units(allowed: [.milliseconds]))
        Log.capture.info(
            "Lifted=\(wasLifted) instances=\(instanceCount) cutout=\(subject.width)x\(subject.height) in \(duration, privacy: .public)"
        )
        return LiftedSubject(
            originalJPEG: originalJPEG,
            cutoutPNG: cutoutPNG,
            taggingJPEG: taggingJPEG,
            preview: UIImage(cgImage: subject),
            instanceCount: instanceCount,
            aspectRatio: Double(subject.width) / Double(max(subject.height, 1)),
            wasLifted: wasLifted,
            elapsed: elapsed
        )
    }
}
