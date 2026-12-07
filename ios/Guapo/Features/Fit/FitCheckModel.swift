import Foundation
import GuapoCore
import Observation
import OSLog
import UIKit

/// The mirror check: a fit pic in, a verdict with numbered notes out.
///
/// The photo lives in memory for the length of the check and is never
/// uploaded to storage or saved; only the written result is kept.
@Observable
final class FitCheckModel: Identifiable {
    enum Stage: Equatable {
        case capture
        case preparing
        /// Photo in hand: confirm what you're wearing and where you're going.
        case details
        case checking
        case result(FitCheckResult)
        case failed(UserFacingError)
    }

    private(set) var stage: Stage = .capture
    private(set) var photo: ModelPhoto?
    /// What you say you're wearing, in slot order. Defaults to today's look.
    private(set) var selected: [UUID] = []
    var occasion: Occasion?
    /// Notes from the result you've saved, so their buttons read "Saved".
    private(set) var savedNotes: Set<String> = []
    private(set) var savingNote: String?

    @ObservationIgnored private let backend: any ClosetBackend
    @ObservationIgnored private let closet: ClosetStore
    @ObservationIgnored private let profile: FitProfileStore
    @ObservationIgnored private var task: Task<Void, Never>?

    init(backend: any ClosetBackend, closet: ClosetStore, profile: FitProfileStore, today: TodayModel) {
        self.backend = backend
        self.closet = closet
        self.profile = profile
        let look = today.worn ?? today.current?.look
        selected = look?.itemIDs ?? []
        occasion = today.occasion
    }

    convenience init(app: AppModel) {
        self.init(backend: app.backend, closet: app.closet, profile: app.fitProfile, today: app.today)
    }

    var selectedItems: [Item] {
        selected.compactMap(closet.item)
    }

    var canCheck: Bool { photo != nil && stage == .details }

    // MARK: Photo

    func usePhoto(loading load: @escaping @Sendable () async throws -> Data?) {
        prepare {
            guard let data = try await load() else { return nil }
            return await Task.detached(priority: .userInitiated) { ModelPhoto(data: data) }.value
        }
    }

    func usePhoto(_ image: UIImage) {
        prepare { ModelPhoto(image: image) }
    }

    private func prepare(_ make: @escaping () async throws -> ModelPhoto?) {
        task?.cancel()
        stage = .preparing
        task = Task {
            do {
                guard let photo = try await make() else {
                    throw UserFacingError("That photo couldn't be opened. Try another one.")
                }
                guard !Task.isCancelled else { return }
                self.photo = photo
                stage = .details
            } catch {
                guard !Task.isCancelled else { return }
                stage = .failed(.from(error, while: "open that photo"))
            }
        }
    }

    // MARK: Pieces

    func toggle(_ item: Item) {
        if let index = selected.firstIndex(of: item.id) {
            selected.remove(at: index)
        } else if selected.count < FitCheckRequest.maxPieces {
            selected.append(item.id)
        }
    }

    func isSelected(_ item: Item) -> Bool {
        selected.contains(item.id)
    }

    // MARK: Checking

    func check() {
        guard let photo else { return }
        task?.cancel()
        stage = .checking
        let today = CalendarDay.today()
        let items = selectedItems
        let request = FitCheckRequest(
            photo: photo.jpeg,
            pieces: items,
            idleDays: { [closet] item in
                Freshness.idleDays(for: item, stats: closet.stats(for: item.id), today: today)
            },
            profile: profile.profile,
            occasion: occasion
        )
        task = Task {
            do {
                let response = try await backend.fitCheck(request)
                guard !Task.isCancelled else { return }
                let result = request.result(from: response)
                stage = .result(result)
                await keep(result)
            } catch {
                guard !Task.isCancelled, !(error is CancellationError) else { return }
                Log.app.notice("Fit check failed: \(String(describing: error), privacy: .public)")
                stage = .failed(.from(error, while: "check this fit"))
            }
        }
    }

    /// The written result goes into your history. Failing to keep it doesn't
    /// undo the check you're reading, so it's logged, not shown.
    private func keep(_ result: FitCheckResult) async {
        do {
            try await backend.saveFitCheck(result)
        } catch {
            Log.app.notice("Couldn't save the fit check: \(String(describing: error), privacy: .public)")
        }
    }

    func cancel() {
        task?.cancel()
    }

    /// Back to the start with nothing kept.
    func startOver() {
        task?.cancel()
        photo = nil
        savedNotes = []
        stage = .capture
    }

    // MARK: Notes worth keeping

    /// Adds a note to the piece it's about, or to your fit profile.
    func save(_ note: FitNoteSuggestion) async throws {
        guard savingNote == nil, !savedNotes.contains(note.id) else { return }
        savingNote = note.id
        defer { savingNote = nil }
        if let itemID = note.itemID {
            guard var item = closet.item(itemID) else { throw BackendError.notFound }
            item.fitNotes = Self.appending(note.note, to: item.fitNotes)
            try await closet.update(item)
        } else {
            var updated = profile.profile
            updated.notes.append(note.note)
            try await profile.save(updated)
        }
        savedNotes.insert(note.id)
    }

    /// "Runs long; crops short on me", kept under the column's 1000 characters.
    static func appending(_ note: String, to existing: String?) -> String {
        let current = existing?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !current.isEmpty else { return note }
        if current.localizedCaseInsensitiveContains(note) { return current }
        let separator = current.hasSuffix(".") || current.hasSuffix(";") ? " " : "; "
        return String((current + separator + note).prefix(1000))
    }

    func noteTarget(_ note: FitNoteSuggestion) -> String {
        guard let itemID = note.itemID else { return "your fit profile" }
        return closet.item(itemID)?.name ?? "this piece"
    }
}
