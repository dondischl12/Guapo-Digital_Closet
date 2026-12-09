import CoreGraphics
import Foundation
import GuapoCore
import Testing
import UIKit
@testable import Guapo

@Suite("Photo compactor")
@MainActor
struct PhotoCompactorTests {
    let backend = ScriptedBackend()
    let defaults: UserDefaults
    let item: Item
    let owner = UUID()

    init() throws {
        defaults = try #require(UserDefaults(suiteName: "PhotoCompactorTests.\(UUID().uuidString)"))
        item = try #require(SampleCloset.snapshot().items.first)
    }

    /// A full-colour cutout, as pieces were stored before: shaded, with a fabric-like grain
    /// and a clear margin.
    private func bigCutout(width: Int = 1300, height: Int = 500) throws -> Data {
        var rgba = [UInt8](repeating: 0, count: width * height * 4)
        for y in 20..<height - 20 {
            for x in 30..<width - 30 {
                let offset = (y * width + x) * 4
                let grain = fabricGrain(x: x, y: y)
                rgba.replaceSubrange(offset..<offset + 4, with: [
                    UInt8(x * 200 / width + grain), UInt8(y * 200 / height + grain), UInt8(60 + grain), 255,
                ])
            }
        }
        let image = try #require(CutoutRenderer.image(MaskedPixels(rgba: rgba, width: width, height: height)))
        return try #require(ImageProcessing.pngData(image))
    }

    private func photo(width: Int, height: Int) throws -> Data {
        var rgba = [UInt8](repeating: 255, count: width * height * 4)
        for offset in stride(from: 0, to: rgba.count, by: 4) {
            rgba[offset] = UInt8(offset / 4 % 251)
        }
        let image = try #require(CutoutRenderer.image(MaskedPixels(rgba: rgba, width: width, height: height)))
        return try #require(ImageProcessing.jpegData(image, quality: 0.9))
    }

    private var done: [String] {
        defaults.stringArray(forKey: PhotoCompactor.doneKey(owner)) ?? []
    }

    @Test func itReadsWhatNeedsShrinkingFromTheHeader() throws {
        let big = try bigCutout()
        #expect(PhotoCompactor.cutoutNeedsShrinking(big))
        let small = try #require(CutoutRenderer.storedCutout(big, quarterTurns: 0))
        #expect(!PhotoCompactor.cutoutNeedsShrinking(small))
        #expect(try !PhotoCompactor.cutoutNeedsShrinking(photo(width: 40, height: 30)), "a JPEG isn't a cutout")
        #expect(!PhotoCompactor.cutoutNeedsShrinking(Data([0x89, 0x50])), "too short to read")

        #expect(try PhotoCompactor.originalNeedsShrinking(photo(width: 2048, height: 1536)))
        #expect(try !PhotoCompactor.originalNeedsShrinking(photo(width: 1600, height: 1200)))
    }

    @Test func oldPiecesAreStoredSmallOnce() async throws {
        let cutout = try bigCutout()
        try await backend.uploadPhotos(original: photo(width: 2048, height: 1536), cutout: cutout, for: item)
        let compactor = PhotoCompactor(backend: backend, defaults: defaults)

        compactor.start(items: [item], owner: owner) { _ in true }
        await compactor.finish()

        let storedCutout = try #require(backend.replacedPhotos[item.cutoutPath])
        #expect(!PhotoCompactor.cutoutNeedsShrinking(storedCutout))
        #expect(storedCutout.count * 4 < cutout.count)
        let storedOriginal = try #require(backend.replacedPhotos[item.imagePath])
        #expect(ImageProcessing.pixelSize(of: storedOriginal) == CGSize(width: 1600, height: 1200))
        #expect(done == [item.id.uuidString])

        // Remembered: the next launch doesn't even download it.
        let downloads = backend.count(.downloadPhoto)
        compactor.start(items: [item], owner: owner) { _ in true }
        await compactor.finish()
        #expect(backend.count(.downloadPhoto) == downloads)
    }

    @Test func aPieceSavedSmallIsOnlyChecked() async throws {
        let small = try #require(CutoutRenderer.storedCutout(bigCutout(), quarterTurns: 0))
        try await backend.uploadPhotos(original: photo(width: 1600, height: 1200), cutout: small, for: item)
        let compactor = PhotoCompactor(backend: backend, defaults: defaults)

        compactor.start(items: [item], owner: owner) { _ in true }
        await compactor.finish()

        #expect(backend.count(.replacePhoto) == 0)
        #expect(backend.count(.downloadPhoto) == 1, "a small cutout means the original is small too")
        #expect(done == [item.id.uuidString])
    }

    @Test func aFailedPieceIsTriedAgainNextTime() async throws {
        try await backend.uploadPhotos(original: photo(width: 2048, height: 1536), cutout: bigCutout(), for: item)
        backend.failures[.replacePhoto] = BackendError.offline
        let compactor = PhotoCompactor(backend: backend, defaults: defaults)

        compactor.start(items: [item], owner: owner) { _ in true }
        await compactor.finish()
        #expect(done.isEmpty)

        backend.failures[.replacePhoto] = nil
        compactor.start(items: [item], owner: owner) { _ in true }
        await compactor.finish()
        #expect(done == [item.id.uuidString])
    }

    @Test func aPieceDeletedMeanwhileIsNotWrittenBack() async throws {
        try await backend.uploadPhotos(original: photo(width: 2048, height: 1536), cutout: bigCutout(), for: item)
        let compactor = PhotoCompactor(backend: backend, defaults: defaults)

        compactor.start(items: [item], owner: owner) { _ in false }
        await compactor.finish()

        #expect(backend.count(.replacePhoto) == 0)
        #expect(done.isEmpty)
    }

    @Test func offlineTheRestWaitsForTheNextLaunch() async {
        let items = Array(SampleCloset.snapshot().items.prefix(3))
        backend.failures[.downloadPhoto] = BackendError.offline
        let compactor = PhotoCompactor(backend: backend, defaults: defaults)

        compactor.start(items: items, owner: owner) { _ in true }
        await compactor.finish()

        #expect(backend.count(.downloadPhoto) == 1, "no point asking for the other two")
        #expect(done.isEmpty)
    }

    @Test func theDoneListOnlyKeepsPiecesStillInTheCloset() async {
        let deleted = UUID().uuidString
        defaults.set([deleted, item.id.uuidString], forKey: PhotoCompactor.doneKey(owner))
        let compactor = PhotoCompactor(backend: backend, defaults: defaults)

        compactor.start(items: [item], owner: owner) { _ in true }
        await compactor.finish()

        #expect(done == [item.id.uuidString])
        #expect(backend.count(.downloadPhoto) == 0)
    }

    @Test func missingPhotosHaveNothingToShrink() async {
        let compactor = PhotoCompactor(backend: backend, defaults: defaults)
        compactor.start(items: [item], owner: owner) { _ in true }
        await compactor.finish()
        #expect(backend.count(.replacePhoto) == 0)
        #expect(done == [item.id.uuidString])
    }
}
