import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
@testable import Guapo

/// A mirror pic goes to the model and nowhere else, but even that copy
/// shouldn't say where it was taken. The picker hands over the original file,
/// location and all; `ModelPhoto` re-encodes bare pixels.
@Suite("Photo privacy")
struct ModelPhotoTests {
    @Test func locationAndCameraDetailsAreStripped() throws {
        let original = try photoWithMetadata(orientation: 1)
        #expect(try properties(of: original)[kCGImagePropertyGPSDictionary] != nil, "the fixture carries a location")

        let photo = try #require(ModelPhoto(data: original))
        let sent = try properties(of: photo.jpeg)

        #expect(sent[kCGImagePropertyGPSDictionary] == nil)
        let tiff = sent[kCGImagePropertyTIFFDictionary] as? [CFString: Any] ?? [:]
        #expect(tiff[kCGImagePropertyTIFFMake] == nil)
        #expect(tiff[kCGImagePropertyTIFFModel] == nil)
        let exif = sent[kCGImagePropertyExifDictionary] as? [CFString: Any] ?? [:]
        #expect(exif[kCGImagePropertyExifDateTimeOriginal] == nil)
        #expect(exif[kCGImagePropertyExifUserComment] == nil)
    }

    @Test func aSidewaysPhotoComesOutUpright() throws {
        // Stored 600×400 and tagged "rotate 90° to view": a portrait shot.
        let photo = try #require(ModelPhoto(data: photoWithMetadata(orientation: 6)))
        #expect(photo.image.width == 400)
        #expect(photo.image.height == 600)
        let sent = try properties(of: photo.jpeg)
        #expect((sent[kCGImagePropertyOrientation] as? Int ?? 1) == 1)
    }

    // MARK: Fixtures

    /// A 600×400 JPEG with a location, a camera and a capture time, as a phone writes it.
    private func photoWithMetadata(orientation: Int) throws -> Data {
        let pixels = try #require(ImageProcessing.downsample(samplePhotoJPEG(size: CGSize(width: 600, height: 400)), maxPixelSize: 600))
        let output = NSMutableData()
        let destination = try #require(
            CGImageDestinationCreateWithData(output as CFMutableData, UTType.jpeg.identifier as CFString, 1, nil)
        )
        let metadata: [CFString: Any] = [
            kCGImagePropertyOrientation: orientation,
            kCGImagePropertyGPSDictionary: [
                kCGImagePropertyGPSLatitude: 42.3398,
                kCGImagePropertyGPSLatitudeRef: "N",
                kCGImagePropertyGPSLongitude: 71.0892,
                kCGImagePropertyGPSLongitudeRef: "W",
            ],
            kCGImagePropertyTIFFDictionary: [
                kCGImagePropertyTIFFMake: "Apple",
                kCGImagePropertyTIFFModel: "iPhone",
            ],
            kCGImagePropertyExifDictionary: [
                kCGImagePropertyExifDateTimeOriginal: "2026:12:07 08:15:00",
                kCGImagePropertyExifUserComment: "hallway mirror",
            ],
        ]
        CGImageDestinationAddImage(destination, pixels, metadata as CFDictionary)
        try #require(CGImageDestinationFinalize(destination))
        return output as Data
    }

    private func properties(of jpeg: Data) throws -> [CFString: Any] {
        let source = try #require(CGImageSourceCreateWithData(jpeg as CFData, nil))
        return try #require(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
    }
}
