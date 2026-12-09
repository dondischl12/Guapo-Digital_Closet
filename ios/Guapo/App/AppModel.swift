import Foundation
import GuapoCore
import Observation
import OSLog
import SwiftData

/// The app's composition root: picks a backend, owns every store, and follows
/// the auth session. Views get these through the SwiftUI environment.
@Observable
final class AppModel {
    enum Session: Equatable {
        case launching
        case signedOut
        case signedIn(AuthSnapshot)
    }

    let configuration: AppConfiguration
    let auth: any AuthService
    let backend: any ClosetBackend
    let closet: ClosetStore
    let fitProfile: FitProfileStore
    let images: ImageStore
    let weather: WeatherService
    let today: TodayModel
    let toasts = ToastCenter()

    private(set) var session: Session = .launching
    var selectedTab: AppTab = .today
    /// The Add Item flow, presented above the tab bar from anywhere.
    var isAddingItem = false

    @ObservationIgnored private let cache: ClosetCache?
    @ObservationIgnored private let compactor: PhotoCompactor
    @ObservationIgnored private var sessionTask: Task<Void, Never>?
    @ObservationIgnored private var activationTask: Task<Void, Never>?

    /// - Parameters:
    ///   - backend: Overrides the one the configuration names (previews, tests).
    ///   - cacheContainer: Nil runs without the offline cache.
    ///   - defaults: Where Today remembers its looks and the weather its place.
    ///   - imageDirectory: The on-disk photo cache; nil keeps photos in memory only.
    ///   - weather: Overrides the forecast source (tests). Demo mode never asks for location.
    init(
        configuration: AppConfiguration,
        backend: (any AuthService & ClosetBackend)? = nil,
        cacheContainer: ModelContainer?,
        defaults: UserDefaults = .standard,
        imageDirectory: URL? = ImageStore.defaultDirectory(),
        weather: WeatherService? = nil
    ) {
        self.configuration = configuration
        let service: any AuthService & ClosetBackend = backend ?? {
            switch configuration.backend {
            case let .supabase(url, publishableKey):
                SupabaseService(url: url, publishableKey: publishableKey)
            case .demo:
                DemoBackend()
            }
        }()
        auth = service
        self.backend = service
        cache = cacheContainer.map(ClosetCache.init(container:))
        closet = ClosetStore(backend: service, cache: cache)
        fitProfile = FitProfileStore(backend: service, cache: cache)
        images = ImageStore(backend: service, directory: imageDirectory)
        compactor = PhotoCompactor(backend: service, defaults: defaults)
        let forecast = weather ?? WeatherService(demo: configuration.isDemo, defaults: defaults)
        self.weather = forecast
        today = TodayModel(
            closet: closet,
            backend: service,
            profile: fitProfile,
            weather: forecast,
            defaults: defaults
        )
    }

    static func live() -> AppModel {
        let configuration = AppConfiguration.load()
        if case let .demo(reason) = configuration.backend {
            Log.app.notice("Demo mode: \(reason, privacy: .public)")
        }
        return AppModel(configuration: configuration, cacheContainer: ClosetCache.makeContainer())
    }

    var isDemo: Bool { configuration.isDemo }

    var account: AuthSnapshot? {
        if case let .signedIn(snapshot) = session { return snapshot }
        return nil
    }

    // MARK: Session

    /// Follows auth state for the life of the app. Safe to call repeatedly.
    func start() {
        guard sessionTask == nil else { return }
        let states = auth.authStates()
        sessionTask = Task { [weak self] in
            for await snapshot in states {
                self?.apply(snapshot)
            }
        }
    }

    private func apply(_ snapshot: AuthSnapshot) {
        guard let userID = snapshot.userID else {
            let wasSignedIn = account != nil
            session = .signedOut
            if wasSignedIn { wipeLocalData() }
            return
        }
        let previousUserID = account?.userID
        session = .signedIn(snapshot)
        // Token refreshes and profile updates re-emit the same user: nothing to do.
        guard previousUserID != userID else { return }
        // A different account without a sign-out in between: never mix their data.
        if previousUserID != nil { wipeLocalData(keepSession: true) }

        activationTask?.cancel()
        activationTask = Task { [closet, fitProfile, today, compactor, isDemo] in
            today.activate(for: userID)
            async let closetReady: Void = closet.activate(for: userID)
            async let profileReady: Void = fitProfile.activate(for: userID)
            _ = await (closetReady, profileReady)
            today.closetDidChange()
            // Pieces saved before photos were stored small get shrunk, quietly.
            // Only from the server's list: a cached one may hold pieces deleted elsewhere.
            guard !isDemo, !Task.isCancelled, closet.isFresh else { return }
            compactor.start(items: closet.items, owner: userID) { closet.item($0) != nil }
        }
    }

    /// Re-fetches everything: pull to refresh, and returning to the foreground.
    func refresh() async {
        guard account != nil else { return }
        images.retryFailed()
        async let closetRefresh: Void = closet.refresh()
        async let profileRefresh: Void = fitProfile.refresh()
        async let weatherRefresh: Void = weather.refresh()
        _ = await (closetRefresh, profileRefresh, weatherRefresh)
    }

    /// Magic-link redirects (`guapo://auth-callback#…`).
    func handle(_ url: URL) async {
        guard url.scheme == AppConfiguration.authRedirectURL.scheme else { return }
        do {
            try await auth.handleRedirect(url)
        } catch {
            Log.auth.notice("Magic link rejected: \(error.localizedDescription, privacy: .public)")
            switch error {
            case BackendError.offline, is URLError:
                // The link may be fine; the connection isn't. Say so instead of "expired".
                toasts.show(.from(error, while: "open that sign-in link"))
            default:
                toasts.show(UserFacingError("That sign-in link has expired. Ask for a new code.", isRetryable: false))
            }
        }
    }

    func signOut() async {
        do {
            try await auth.signOut()
        } catch {
            toasts.show(.from(error, while: "sign out"))
        }
    }

    /// Nothing of a previous account stays on the device.
    private func wipeLocalData(keepSession: Bool = false) {
        activationTask?.cancel()
        activationTask = nil
        compactor.stop()
        closet.reset()
        fitProfile.reset()
        today.reset()
        weather.reset()
        images.removeAll()
        cache?.removeAll()
        isAddingItem = false
        if !keepSession { selectedTab = .today }
    }
}
