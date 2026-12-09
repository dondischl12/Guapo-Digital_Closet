import CoreVideo
import Foundation
import GuapoCore
import OSLog
import UIKit
import Vision

/// The result of lifting a garment off its background on-device.
nonisolated struct LiftedSubject: Sendable {
    /// Upright, ≤2048 px JPEG: kept as `original.jpg` for v1/v2 features.
    let originalJPEG: Data
    /// What the app draws everywhere: the catalog cutout (straightened and
    /// touched up), or the whole photo when nothing could be lifted.
    let cutout: CutoutPicture
    /// The cutout as shot, for "Original look"; nil when nothing was lifted.
    let plainCutout: CutoutPicture?
    /// The catalog cutout flattened on white, ≤768 px: what the tagger sees.
    /// Small enough to keep the Edge Function request well under its limit.
    let taggingJPEG: Data
    /// Separate foreground objects Vision found. Two usually means a pair of shoes.
    let instanceCount: Int
    /// The piece runs off the photo's edge, so part of it is missing.
    let runsOffPhoto: Bool
    let elapsed: Duration

    /// False when Vision found no subject (or isn't available, as in some
    /// Simulators): the whole photo is used as is.
    var wasLifted: Bool { plainCutout != nil }
}

/// One version of a cutout: a transparent PNG and its preview.
nonisolated struct CutoutPicture: Sendable {
    let png: Data
    let preview: UIImage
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
/// as "lift subject" in Photos), then GuapoCore's catalog touch-up: turned
/// upright, white-balanced, evened out. Runs entirely on-device and costs
/// nothing.
nonisolated enum SubjectLifter {
    /// The photo is read at this size; the cutout is made from it.
    static let originalMaxPixels = 2048
    /// The original is stored smaller: it's only shown on the piece's page.
    static let storedOriginalMaxPixels = 1600
    static let storedOriginalQuality = 0.8
    static let cutoutMaxPixels = 1400
    static let taggingMaxPixels = 768

    /// - Parameter imageData: Camera or library data in any format ImageIO reads (HEIC, JPEG, PNG…).
    @concurrent
    static func lift(_ imageData: Data) async throws -> LiftedSubject {
        let clock = ContinuousClock()
        let start = clock.now

        guard let base = ImageProcessing.downsample(imageData, maxPixelSize: originalMaxPixels) else {
            throw SubjectLiftError.unreadableImage
        }
        guard let stored = ImageProcessing.scaled(base, maxPixelSize: storedOriginalMaxPixels),
              let originalJPEG = ImageProcessing.jpegData(stored, quality: storedOriginalQuality)
        else {
            throw SubjectLiftError.encodingFailed
        }
        try Task.checkCancellation()

        var lifted: CatalogCutout?
        var instanceCount = 0
        do {
            let handler = ImageRequestHandler(base)
            if let observation = try await handler.perform(GenerateForegroundInstanceMaskRequest()),
               !observation.allInstances.isEmpty
            {
                let buffer = try observation.generateScaledMask(for: observation.allInstances, scaledToImageFrom: handler)
                try Task.checkCancellation()
                lifted = maskBytes(buffer, width: base.width, height: base.height).flatMap { catalogCutout(base, mask: $0) }
                // Counted only for a cutout: a kept photo is never "one shoe".
                instanceCount = lifted == nil ? 0 : observation.allInstances.count
            }
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            // Vision's model is unavailable on some Simulators and very old
            // devices. The photo still works, just without the cutout.
            Log.capture.notice("Subject lift unavailable: \(error.localizedDescription, privacy: .public)")
        }
        try Task.checkCancellation()

        let shown = lifted?.touchedUp
            ?? ImageProcessing.scaled(base, maxPixelSize: cutoutMaxPixels)
            ?? base
        guard let cutout = picture(shown),
              let flattened = ImageProcessing.flattenedOnWhite(shown, maxPixelSize: taggingMaxPixels),
              let taggingJPEG = ImageProcessing.jpegData(flattened, quality: 0.8)
        else {
            throw SubjectLiftError.encodingFailed
        }
        let plainCutout = lifted.flatMap { picture($0.plain) }

        let elapsed = clock.now - start
        let duration = elapsed.formatted(.units(allowed: [.milliseconds]))
        let angle = lifted?.angle ?? 0
        let size = "\(shown.width)x\(shown.height)"
        Log.capture.info(
            "Lifted=\(lifted != nil) instances=\(instanceCount) turned=\(angle)° cutout=\(size) in \(duration, privacy: .public)"
        )
        return LiftedSubject(
            originalJPEG: originalJPEG,
            cutout: cutout,
            plainCutout: plainCutout,
            taggingJPEG: taggingJPEG,
            instanceCount: instanceCount,
            runsOffPhoto: lifted?.runsOffPhoto ?? false,
            elapsed: elapsed
        )
    }

    /// Both versions of a cutout, at most `cutoutMaxPixels`, cropped to the piece.
    struct CatalogCutout {
        /// Turned upright and touched up.
        let touchedUp: CGImage
        /// As shot.
        let plain: CGImage
        /// Degrees it was turned clockwise.
        let angle: Double
        /// The piece runs off the photo, so it wasn't turned.
        let runsOffPhoto: Bool
    }

    /// The cutout as shot, and the catalog version: turned upright (unless the
    /// piece runs off the photo, where turning would tilt the cut line) and
    /// touched up, with the light read off the photo's own background.
    static func catalogCutout(_ photo: CGImage, mask: [UInt8]) -> CatalogCutout? {
        guard let whole = CutoutRenderer.masked(photo, mask: mask),
              let crop = TouchUp.opaqueBounds(rgba: whole.rgba, width: whole.width, height: whole.height),
              let maskImage = CutoutRenderer.maskImage(mask, width: photo.width, height: photo.height),
              let plain = CutoutRenderer.cutout(of: photo, mask: maskImage, crop: crop, degrees: 0, maxPixelSize: cutoutMaxPixels)
        else { return nil }
        let backdrop = TouchUp.measureBackdrop(rgba: whole.rgba, width: whole.width, height: whole.height)
        let runsOff = TouchUp.runsOffPhoto(rgba: whole.rgba, width: whole.width, height: whole.height)
        let angle = runsOff ? 0 : TouchUp.levelAngle(rgba: plain.rgba, width: plain.width, height: plain.height)
        let turned = angle == 0
            ? plain
            : CutoutRenderer.cutout(of: photo, mask: maskImage, crop: crop, degrees: angle, maxPixelSize: cutoutMaxPixels) ?? plain
        var touchedUp = turned
        touchedUp.rgba = TouchUp.apply(rgba: turned.rgba, width: turned.width, height: turned.height, backdrop: backdrop)
        guard let touchedUpImage = CutoutRenderer.image(touchedUp), let plainImage = CutoutRenderer.image(plain) else { return nil }
        return CatalogCutout(touchedUp: touchedUpImage, plain: plainImage, angle: angle, runsOffPhoto: runsOff)
    }

    /// Vision's mask as one byte a pixel at the photo's size, rows top to
    /// bottom; nil for a pixel format it doesn't use for masks.
    static func maskBytes(_ buffer: CVPixelBuffer, width: Int, height: Int) -> [UInt8]? {
        CVPixelBufferLockBaseAddress(buffer, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(buffer) else { return nil }
        let maskWidth = CVPixelBufferGetWidth(buffer)
        let maskHeight = CVPixelBufferGetHeight(buffer)
        let rowBytes = CVPixelBufferGetBytesPerRow(buffer)
        let read: (Int, Int) -> Double
        switch CVPixelBufferGetPixelFormatType(buffer) {
        case kCVPixelFormatType_OneComponent32Float:
            read = { row, column in Double(base.load(fromByteOffset: row * rowBytes + column * 4, as: Float32.self)) }
        case kCVPixelFormatType_OneComponent16Half:
            read = { row, column in Double(base.load(fromByteOffset: row * rowBytes + column * 2, as: Float16.self)) }
        case kCVPixelFormatType_OneComponent8:
            read = { row, column in Double(base.load(fromByteOffset: row * rowBytes + column, as: UInt8.self)) / 255 }
        default:
            Log.capture.notice("Unexpected mask format \(CVPixelBufferGetPixelFormatType(buffer))")
            return nil
        }
        // Normally the photo's own size; otherwise the nearest mask pixel.
        var mask = [UInt8](repeating: 0, count: width * height)
        for row in 0..<height {
            let maskRow = min(maskHeight - 1, row * maskHeight / height)
            for column in 0..<width {
                let maskColumn = min(maskWidth - 1, column * maskWidth / width)
                let value = min(max(read(maskRow, maskColumn), 0), 1)
                mask[row * width + column] = UInt8((value * 255).rounded())
            }
        }
        return mask
    }

    private static func picture(_ image: CGImage) -> CutoutPicture? {
        ImageProcessing.pngData(image).map { CutoutPicture(png: $0, preview: UIImage(cgImage: image)) }
    }
}
