import Foundation
import GuapoCore
import Observation
import OSLog
import UIKit

/// Loads garment photos from the private bucket with three cache levels:
/// memory (decoded, size-capped) → disk (Caches/garments) → network.
/// Concurrent requests for the same path share one download.
@Observable
final class ImageStore {
    /// Longest side of decoded images. Cards and flat-lay pieces are at most
    /// ~300 pt wide, so this stays sharp at 3× without holding full bitmaps.
    static let displayMaxPixels = 900

    /// Width ÷ height of each loaded cutout, by storage path. Observed, so the
    /// flat lay settles into exact proportions as pieces arrive.
    private(set) var aspectRatios: [String: Double] = [:]
    /// Bumped when it's worth retrying photos that failed to load (pull to
    /// refresh, back in the foreground). Views include it in their task id.
    private(set) var retryToken = 0

    @ObservationIgnored private let backend: any ClosetBackend
    @ObservationIgnored private let memory = NSCache<NSString, UIImage>()
    @ObservationIgnored private var inFlight: [String: Task<UIImage?, Never>] = [:]
    @ObservationIgnored private let directory: URL?
    /// Bumped on sign-out. A load that began before it must not cache its
    /// photo, in memory or on disk, when it finishes.
    @ObservationIgnored private var epoch = 0
    @ObservationIgnored private var failedPaths: Set<String> = []
    /// Disk writes and deletes run in order, so a wipe can't be overtaken by
    /// a write that was queued before it.
    @ObservationIgnored private let disk = DiskQueue()

    init(backend: any ClosetBackend, directory: URL? = ImageStore.defaultDirectory()) {
        self.backend = backend
        self.directory = directory
        memory.totalCostLimit = 120 * 1024 * 1024
        if let directory {
            try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        }
    }

    nonisolated static func defaultDirectory() -> URL? {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?
            .appending(path: "garments", directoryHint: .isDirectory)
    }

    /// Sample-closet items have no photos; views draw a swatch instead.
    static func isPlaceholder(_ path: String) -> Bool {
        path.hasPrefix(SampleCloset.demoPathPrefix)
    }

    /// Synchronous memory hit, so cached images appear without a flash.
    func cachedImage(for path: String) -> UIImage? {
        memory.object(forKey: path as NSString)
    }

    func image(for path: String) async -> UIImage? {
        guard !Self.isPlaceholder(path) else { return nil }
        if let cached = cachedImage(for: path) { return cached }
        if let pending = inFlight[path] { return await pending.value }

        let task = Task { await load(path) }
        inFlight[path] = task
        let image = await task.value
        if inFlight[path] == task { inFlight[path] = nil }
        return image
    }

    /// Lets photos that failed to load try again (they show swatches until then).
    func retryFailed() {
        guard !failedPaths.isEmpty else { return }
        failedPaths = []
        retryToken += 1
    }

    /// Best-guess proportions for an item before (or without) its photo.
    func aspectRatio(for item: Item) -> Double {
        aspectRatios[item.cutoutPath] ?? SampleCloset.placeholderAspectRatio(for: item.category)
    }

    /// Seeds the caches right after an upload, so a new piece shows instantly.
    func store(_ data: Data, preview: UIImage, for path: String) {
        remember(preview, for: path)
        guard let url = fileURL(for: path) else { return }
        disk.write(data, to: url)
    }

    func forget(_ paths: [String]) {
        for path in paths {
            memory.removeObject(forKey: path as NSString)
            aspectRatios[path] = nil
            failedPaths.remove(path)
            if let url = fileURL(for: path) {
                disk.remove(url)
            }
        }
    }

    /// Sign-out: drop every cached photo.
    func removeAll() {
        epoch += 1
        inFlight.values.forEach { $0.cancel() }
        inFlight = [:]
        failedPaths = []
        memory.removeAllObjects()
        aspectRatios = [:]
        if let directory {
            disk.removeContents(of: directory)
        }
    }

    // MARK: Private

    private func load(_ path: String) async -> UIImage? {
        let epoch = epoch
        let url = fileURL(for: path)
        if let url, let image = await ImageFiles.decode(contentsOf: url, maxPixelSize: Self.displayMaxPixels) {
            guard epoch == self.epoch else { return nil }
            remember(image, for: path)
            return image
        }
        do {
            let data = try await backend.downloadPhoto(at: path)
            guard let image = await ImageFiles.decode(data, maxPixelSize: Self.displayMaxPixels) else {
                Log.images.error("Undecodable image at \(path, privacy: .private)")
                failedPaths.insert(path)
                return nil
            }
            // Signed out while this was downloading: the photo isn't ours to keep.
            guard epoch == self.epoch, !Task.isCancelled else { return nil }
            remember(image, for: path)
            if let url { disk.write(data, to: url) }
            return image
        } catch is CancellationError {
            return nil
        } catch {
            Log.images.notice("Image download failed: \(error.localizedDescription, privacy: .public)")
            if epoch == self.epoch { failedPaths.insert(path) }
            return nil
        }
    }

    private func remember(_ image: UIImage, for path: String) {
        let pixels = image.size.width * image.scale * image.size.height * image.scale
        memory.setObject(image, forKey: path as NSString, cost: Int(pixels * 4))
        if image.size.height > 0 {
            aspectRatios[path] = image.size.width / image.size.height
        }
    }

    private func fileURL(for path: String) -> URL? {
        // Paths are "<owner>/items/<item>/cutout.png": flatten them into one safe file name.
        directory?.appending(path: path.replacingOccurrences(of: "/", with: "_"), directoryHint: .notDirectory)
    }
}

/// Decoding, kept off the main actor. Reads may run in parallel.
private nonisolated enum ImageFiles {
    @concurrent
    static func decode(contentsOf url: URL, maxPixelSize: Int) async -> UIImage? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return decodeNow(data, maxPixelSize: maxPixelSize)
    }

    @concurrent
    static func decode(_ data: Data, maxPixelSize: Int) async -> UIImage? {
        decodeNow(data, maxPixelSize: maxPixelSize)
    }

    private static func decodeNow(_ data: Data, maxPixelSize: Int) -> UIImage? {
        ImageProcessing.downsample(data, maxPixelSize: maxPixelSize).map { UIImage(cgImage: $0) }
    }
}

/// Disk writes and deletes, off the main actor and strictly in the order they
/// were asked for: one serial queue, fire and forget.
private final nonisolated class DiskQueue: Sendable {
    private let queue = DispatchQueue(label: "app.guapo.images.disk", qos: .utility)

    func write(_ data: Data, to url: URL) {
        queue.async {
            do {
                try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            } catch {
                Log.images.notice("Couldn't cache image to disk: \(error.localizedDescription, privacy: .public)")
            }
        }
    }

    func remove(_ url: URL) {
        queue.async { try? FileManager.default.removeItem(at: url) }
    }

    func removeContents(of directory: URL) {
        queue.async {
            let files = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
            for file in files {
                try? FileManager.default.removeItem(at: file)
            }
        }
    }
}
