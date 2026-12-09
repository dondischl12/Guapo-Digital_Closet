import Foundation
import GuapoCore
import OSLog

/// Shrinks the photos of pieces saved before they were stored small: a
/// cutout becomes a 1024-px palette PNG (`CutoutRenderer.storedCutout`), an
/// original a 1600-px JPEG. They look the same; storage (the free project's
/// 1 GB, shared with friends) and downloads shrink about sevenfold.
///
/// Runs once the server's closet is in, quietly, one piece at a time at
/// background priority. A finished piece is remembered on this device and
/// never downloaded again; one that fails is tried again on the next launch,
/// and so is everything after it when the rest would fail the same way
/// (offline, signed out, storage full). The website has a twin
/// (web/src/data/photoCompactor.ts) that works the same way.
@MainActor
final class PhotoCompactor {
    private let backend: any ClosetBackend
    private let defaults: UserDefaults
    private var task: Task<Void, Never>?

    init(backend: any ClosetBackend, defaults: UserDefaults) {
        self.backend = backend
        self.defaults = defaults
    }

    /// Starts on the pieces not done yet; replaces any run in progress.
    /// - Parameter hasPiece: Whether a piece is still in the closet. One
    ///   deleted meanwhile has had its photos removed, and writing a smaller
    ///   one back would leave a file no piece points to.
    func start(items: [Item], owner: UUID, hasPiece: @escaping @MainActor (UUID) -> Bool) {
        stop()
        let key = Self.doneKey(owner)
        // Pieces deleted since drop out of the list, so it never outgrows the closet.
        let ids = Set(items.map(\.id.uuidString))
        let done = Set((defaults.stringArray(forKey: key) ?? []).filter(ids.contains))
        defaults.set(done.sorted(), forKey: key)
        let pending = items.filter { !done.contains($0.id.uuidString) }
        guard !pending.isEmpty else { return }
        task = Task(priority: .background) { [weak self] in
            for item in pending {
                guard let self, !Task.isCancelled else { return }
                switch await compact(item, hasPiece: hasPiece) {
                case .done:
                    guard !Task.isCancelled else { return }
                    markDone(item.id, owner: owner)
                case .retry:
                    continue
                case .halt:
                    return
                }
            }
        }
    }

    /// Waits for the current run; for tests.
    func finish() async {
        await task?.value
    }

    func stop() {
        task?.cancel()
        task = nil
    }

    static func doneKey(_ owner: UUID) -> String {
        "photoCompaction.v1.\(owner.uuidString)"
    }

    // MARK: One piece

    private enum Outcome {
        /// Small now, or already was, or has no photos to shrink.
        case done
        /// Tried again next launch.
        case retry
        /// The rest would fail the same way, so they wait for the next launch.
        case halt
    }

    private func compact(_ item: Item, hasPiece: @MainActor (UUID) -> Bool) async -> Outcome {
        do {
            // The cutout goes last: a small cutout then means the original is done too.
            let cutoutData: Data? = item.cutoutPath.lowercased().hasSuffix(".png")
                ? try await download(item.cutoutPath)
                : nil
            if let cutoutData, !Self.cutoutNeedsShrinking(cutoutData) { return .done }

            if let original = try await download(item.imagePath), Self.originalNeedsShrinking(original) {
                let smaller = await Self.shrunkOriginal(original)
                guard try await replace(smaller, at: item.imagePath, of: item, hasPiece: hasPiece) else { return .retry }
            }
            if let cutoutData {
                let smaller = await Self.shrunkCutout(cutoutData)
                guard try await replace(smaller, at: item.cutoutPath, of: item, hasPiece: hasPiece) else { return .retry }
            }
            return .done
        } catch BackendError.offline, BackendError.notSignedIn, BackendError.storageFull {
            return .halt
        } catch {
            Log.images.notice("Couldn't shrink a piece's photos yet: \(error.localizedDescription, privacy: .public)")
            return .retry
        }
    }

    /// Writes the smaller photo over the old one, unless shrinking failed,
    /// the run stopped or the piece is gone.
    private func replace(
        _ data: Data?,
        at path: String,
        of item: Item,
        hasPiece: @MainActor (UUID) -> Bool
    ) async throws -> Bool {
        guard let data, !Task.isCancelled, hasPiece(item.id) else { return false }
        try await backend.replacePhoto(data, at: path)
        return true
    }

    /// A photo that isn't there has nothing to shrink.
    private func download(_ path: String) async throws -> Data? {
        do {
            return try await backend.downloadPhoto(at: path)
        } catch BackendError.notFound {
            return nil
        }
    }

    private func markDone(_ itemID: UUID, owner: UUID) {
        let key = Self.doneKey(owner)
        var done = defaults.stringArray(forKey: key) ?? []
        done.append(itemID.uuidString)
        defaults.set(done, forKey: key)
    }

    // MARK: Deciding and shrinking

    /// A cutout is small when it's a palette PNG (IHDR colour type 3) no
    /// longer than `CutoutRenderer.storedMaxPixels`. Read from the header
    /// alone; anything that isn't a PNG is left alone.
    nonisolated static func cutoutNeedsShrinking(_ data: Data) -> Bool {
        let bytes = [UInt8](data.prefix(26))
        guard bytes.count == 26, bytes.starts(with: [0x89, 0x50, 0x4E, 0x47]) else { return false }
        let width = bytes[16..<20].reduce(0) { $0 << 8 | Int($1) }
        let height = bytes[20..<24].reduce(0) { $0 << 8 | Int($1) }
        return bytes[25] != 3 || max(width, height) > CutoutRenderer.storedMaxPixels
    }

    nonisolated static func originalNeedsShrinking(_ data: Data) -> Bool {
        guard let size = ImageProcessing.pixelSize(of: data) else { return false }
        return Int(max(size.width, size.height)) > SubjectLifter.storedOriginalMaxPixels
    }

    @concurrent
    nonisolated static func shrunkCutout(_ data: Data) async -> Data? {
        CutoutRenderer.storedCutout(data, quarterTurns: 0)
    }

    @concurrent
    nonisolated static func shrunkOriginal(_ data: Data) async -> Data? {
        ImageProcessing.downsample(data, maxPixelSize: SubjectLifter.storedOriginalMaxPixels)
            .flatMap { ImageProcessing.jpegData($0, quality: SubjectLifter.storedOriginalQuality) }
    }
}
