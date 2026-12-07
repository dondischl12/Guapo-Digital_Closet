import Foundation
import GuapoCore
import Observation
import OSLog
import UIKit

/// "Match this photo": the closest look your closet can make to an outfit
/// you saw, and what it's missing. The photo goes to the stylist with the
/// request and is not kept.
@Observable
final class InspoModel {
    struct Match: Equatable {
        let look: StyledLook?
        let missing: [StyleResponse.Missing]
        let readAs: String?
    }

    enum Stage: Equatable {
        case choosing
        case matching
        case matched(Match)
        case failed(UserFacingError)
    }

    private(set) var stage: Stage = .choosing
    /// The picked photo, for the thumbnail while matching and after.
    private(set) var photo: UIImage?

    @ObservationIgnored private let backend: any ClosetBackend
    @ObservationIgnored private let today: TodayModel
    @ObservationIgnored private let profile: FitProfileStore
    @ObservationIgnored private var task: Task<Void, Never>?

    init(backend: any ClosetBackend, today: TodayModel, profile: FitProfileStore) {
        self.backend = backend
        self.today = today
        self.profile = profile
    }

    convenience init(app: AppModel) {
        self.init(backend: app.backend, today: app.today, profile: app.fitProfile)
    }

    /// From the photo library. `load` reads the picked file.
    func match(loading load: @escaping @Sendable () async throws -> Data?) {
        start {
            guard let data = try await load() else { throw UserFacingError("That photo couldn't be opened. Try another one.") }
            return await Task.detached(priority: .userInitiated) { ModelPhoto(data: data) }.value
        }
    }

    func reset() {
        task?.cancel()
        stage = .choosing
        photo = nil
    }

    func cancel() {
        task?.cancel()
    }

    private func start(_ prepare: @escaping () async throws -> ModelPhoto?) {
        task?.cancel()
        stage = .matching
        task = Task {
            do {
                guard let prepared = try await prepare() else {
                    throw UserFacingError("That photo couldn't be read. Try another one.")
                }
                photo = UIImage(cgImage: prepared.image)
                let match = try await match(prepared)
                guard !Task.isCancelled else { return }
                stage = .matched(match)
            } catch {
                guard !Task.isCancelled, !(error is CancellationError) else { return }
                Log.app.notice("Inspo match failed: \(String(describing: error), privacy: .public)")
                stage = .failed(.from(error, while: "match that photo"))
            }
        }
    }

    private func match(_ photo: ModelPhoto) async throws -> Match {
        // Today's occasion and weather still apply; Rediscover doesn't.
        var context = today.context
        context.rediscover = false
        context.pinned = nil
        let pool = today.pool(for: context)
        guard pool.canMakeLook else {
            throw UserFacingError("Your closet needs a top and bottoms (or a dress) that aren't in the wash.", isRetryable: false)
        }
        let request = StyleRequest(mode: .inspo, count: 1, pool: pool, profile: profile.profile, image: photo.jpeg)
        let response = try await backend.style(request)
        let look = request.looks(from: response, stylist: LocalStylist(pool: pool)).first
        return Match(look: look, missing: response.missing, readAs: response.readAs.flatMap(Copy.readAs))
    }
}
