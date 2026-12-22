import Foundation
import GuapoCore
import Observation
import OSLog
import UIKit

/// Photo → on-device lift → AI tags → your edits → saved piece.
@Observable
final class AddItemModel {
    enum Stage: Equatable {
        case choosing
        case lifting
        case review
        case saving
    }

    enum Tagging: Equatable {
        case running
        case done
        case failed(String)
    }

    private(set) var stage: Stage = .choosing
    private(set) var tagging: Tagging = .running
    private(set) var subject: LiftedSubject?
    /// "Original look": the cutout as shot is saved, not the touched-up one.
    var keepsOriginalLook = false
    /// Clockwise quarter turns to stand the piece upright: from the tagger for
    /// a piece shot lying on its side, or from you with Rotate.
    private(set) var quarterTurns = 0
    @ObservationIgnored private var turnedByHand = false
    private(set) var problem: String?
    var draft = ItemDraft()
    /// Validation messages appear only after the first save attempt.
    private(set) var triedToSave = false

    /// Chosen up front so the photos' storage paths exist before the row does.
    private(set) var itemID = UUID()
    private(set) var studio: CutoutPicture?
    private(set) var rendering = false
    var usesStudio = false
    var supportsStudio: Bool { backend is any StudioBackend }

    static func render(_ original: Data, via provider: any StudioBackend) async throws -> CutoutPicture {
        guard let frame = ImageProcessing.downsample(original, maxPixelSize: 504),
              let jpeg = ImageProcessing.jpegData(frame, quality: 0.92) else { throw SubjectLiftError.encodingFailed }
        try Task.checkCancellation()
        let data = try await provider.reshoot(jpeg: jpeg)
        try Task.checkCancellation()
        let result = try await SubjectLifter.lift(data)
        guard let clean = result.plainCutout, !result.runsOffPhoto else { throw SubjectLiftError.encodingFailed }
        return clean
    }

    func reshoot() {
        guard let provider = backend as? any StudioBackend, let subject, stage == .review,
              !rendering, tagging != .running else { return }
        rendering = true
        problem = nil
        work = Task {
            defer { if !Task.isCancelled { rendering = false } }
            do {
                let clean = try await Self.render(subject.originalJPEG, via: provider)
                try Task.checkCancellation()
                studio = clean
                usesStudio = true
            } catch {
                guard !Task.isCancelled else { return }
                problem = "Studio couldn't make a clean version. Your photo is still available."
            }
        }
    }

    @ObservationIgnored private let backend: any ClosetBackend
    @ObservationIgnored private let closet: ClosetStore
    @ObservationIgnored private let images: ImageStore
    @ObservationIgnored private let ownerID: UUID
    @ObservationIgnored private var aiTags: ItemTags?
    @ObservationIgnored private var work: Task<Void, Never>?

    init(backend: any ClosetBackend, closet: ClosetStore, images: ImageStore, ownerID: UUID) {
        self.backend = backend
        self.closet = closet
        self.images = images
        self.ownerID = ownerID
    }

    // MARK: Intents

    /// Photo bytes already in hand.
    func process(_ imageData: Data) {
        importPhoto { imageData }
    }

    /// A camera capture, encoded off the main thread while lifting shows.
    func process(_ image: UIImage) {
        importPhoto { await CaptureEncoding.jpeg(image) }
    }

    /// A library pick. The lifting state shows at once, because loading can
    /// take seconds when the photo has to come down from iCloud first.
    func importPhoto(_ load: @escaping () async throws -> Data?) {
        work?.cancel()
        problem = nil
        stage = .lifting
        work = Task {
            do {
                guard let imageData = try await load() else { throw SubjectLiftError.unreadableImage }
                try Task.checkCancellation()
                let lifted = try await SubjectLifter.lift(imageData)
                try Task.checkCancellation()
                subject = lifted
                stage = .review
                await tag(lifted)
            } catch is CancellationError {
                return
            } catch {
                stage = .choosing
                problem = UserFacingError.from(error, while: "read that photo").message
            }
        }
    }

    func retryTagging() {
        guard let subject else { return }
        work?.cancel()
        work = Task { await tag(subject) }
    }

    /// Skips the AI and fills in the form by hand.
    func tagManually() {
        work?.cancel()
        tagging = .done
    }

    /// The cutout as it will be saved: touched up, or as shot. Turned by
    /// `quarterTurns` when it's saved.
    var shownCutout: CutoutPicture? {
        guard let subject else { return nil }
        if usesStudio, let studio { return studio }
        return keepsOriginalLook ? subject.plainCutout ?? subject.cutout : subject.cutout
    }

    /// What review shows: the shown cutout, turned upright.
    var shownPreview: UIImage? {
        shownCutout.map { CutoutRenderer.turnedPreview($0.preview, quarterTurns: usesStudio ? 0 : quarterTurns) }
    }

    /// Rotate: a quarter turn clockwise, and the tagger's turn no longer applies.
    func turn() {
        turnedByHand = true
        quarterTurns = (quarterTurns + 1) % 4
    }

    func startOver() {
        work?.cancel()
        itemID = UUID()
        rendering = false
        studio = nil
        usesStudio = false
        subject = nil
        keepsOriginalLook = false
        quarterTurns = 0
        turnedByHand = false
        aiTags = nil
        draft = ItemDraft()
        tagging = .running
        problem = nil
        triedToSave = false
        stage = .choosing
    }

    /// - Returns: The saved item, or nil if validation or the upload failed.
    func save() async -> Item? {
        triedToSave = true
        guard !rendering, let subject, let cutout = shownCutout, draft.isValid, stage == .review else { return nil }
        stage = .saving
        problem = nil
        let item = draft.makeItem(id: itemID, owner: ownerID)
        let turns = usesStudio ? 0 : quarterTurns
        guard let png = await Self.stored(cutout.png, quarterTurns: turns),
              let preview = turns == 0 ? cutout.preview : UIImage(data: png)
        else {
            stage = .review
            problem = UserFacingError.from(SubjectLiftError.encodingFailed, while: "save this piece").message
            return nil
        }
        images.store(png, preview: preview, for: item.cutoutPath)
        do {
            let saved = try await closet.add(
                item,
                aiTags: aiTags,
                original: subject.originalJPEG,
                cutout: png
            )
            Log.capture.info("Saved new piece in category \(saved.category.rawValue, privacy: .public)")
            return saved
        } catch {
            images.forget([item.cutoutPath])
            stage = .review
            problem = UserFacingError.from(error, while: "save this piece").message
            return nil
        }
    }

    func cancel() {
        work?.cancel()
    }

    // MARK: Private

    /// Turning and shrinking redraw the whole PNG, so they stay off the main thread.
    @concurrent
    nonisolated static func stored(_ png: Data, quarterTurns: Int) async -> Data? {
        CutoutRenderer.storedCutout(png, quarterTurns: quarterTurns)
    }

    private func tag(_ subject: LiftedSubject) async {
        tagging = .running
        do {
            let response = try await backend.tag(jpeg: subject.taggingJPEG)
            guard !Task.isCancelled else { return }
            aiTags = response.tags
            // Vision saw one object: probably a single shoe. Two: a pair. You can change it.
            draft = ItemDraft(tags: response.tags, singleShoe: subject.instanceCount == 1)
            // Shot lying on its side: stand it up, unless you already turned it yourself.
            if !turnedByHand, let edge = response.tags.topEdge { quarterTurns = edge.quarterTurnsToUpright }
            tagging = .done
            Log.capture
                .info("Tagged by \(response.model, privacy: .public) in \(response.latencyMs) ms after \(response.attempts) attempt(s)")
        } catch is CancellationError {
            return
        } catch {
            // "Fill in myself" or Start over cancelled this; whatever the
            // request threw on the way out isn't news to the user.
            guard !Task.isCancelled else { return }
            Log.capture.notice("Tagging failed: \(String(describing: error), privacy: .public)")
            tagging = .failed(UserFacingError.from(error, while: "tag this piece").message)
        }
    }
}

/// JPEG for a camera capture (orientation kept in EXIF). A 48 MP photo takes
/// long enough to encode that it must not run on the main thread.
private nonisolated enum CaptureEncoding {
    @concurrent
    static func jpeg(_ image: UIImage) async -> Data? {
        image.jpegData(compressionQuality: 0.95)
    }
}
