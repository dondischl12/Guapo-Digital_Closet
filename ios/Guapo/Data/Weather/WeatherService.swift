import CoreLocation
import Foundation
import GuapoCore
import Observation
import OSLog

/// Today's forecast for the stylist: where you are (approximately), or a
/// city you picked, from Open-Meteo. No account, no key, and coordinates are
/// rounded to about a kilometre before they leave the phone.
@Observable
final class WeatherService {
    enum Status: Equatable {
        case idle
        case loading
        case ready
        /// Location is off for Guapo, or unavailable: pick a city instead.
        case needsPlace
        case failed
    }

    /// Where the forecast is for.
    enum Source: Codable, Equatable {
        case here
        case place(OpenMeteo.Place)
    }

    private(set) var forecast: DayForecast?
    private(set) var status: Status = .idle
    private(set) var source: Source = .here

    @ObservationIgnored private let fetcher: any WeatherFetching
    @ObservationIgnored private let locator: any Locating
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let isDemo: Bool
    @ObservationIgnored private var refreshTask: Task<Void, Never>?

    /// A forecast this fresh is reused.
    static let maxAge: TimeInterval = 3600
    private static let storageKey = "guapo.weather"

    init(
        demo: Bool,
        fetcher: any WeatherFetching = URLSession.shared,
        locator: any Locating = DeviceLocator(),
        defaults: UserDefaults = .standard
    ) {
        isDemo = demo
        self.fetcher = fetcher
        self.locator = locator
        self.defaults = defaults
        restore()
    }

    /// The day's weather, boiled down for an outfit. Nil until a forecast arrives.
    var brief: WeatherBrief? {
        forecast?.brief(on: .today(), now: .now)
    }

    /// "Boston" or nil for "where you are".
    var placeName: String? {
        if case let .place(place) = source { return place.name }
        return nil
    }

    // MARK: Refreshing

    /// Fetches a forecast unless a fresh one is cached. Concurrent callers share one fetch.
    func refresh(force: Bool = false) async {
        if !force, let forecast, isFresh(forecast) { return }
        if let refreshTask { return await refreshTask.value }
        let task = Task { await performRefresh() }
        refreshTask = task
        await task.value
        refreshTask = nil
    }

    /// Waits for a forecast at most `timeout`, so styling never stalls on the weather.
    func prepare(timeout: Duration = .seconds(4)) async {
        if let forecast, isFresh(forecast) { return }
        await withTaskGroup(of: Void.self) { group in
            group.addTask { await self.refresh() }
            group.addTask { try? await Task.sleep(for: timeout) }
            await group.next()
            group.cancelAll()
        }
    }

    private func performRefresh() async {
        if isDemo {
            forecast = Self.demoForecast(now: .now)
            status = .ready
            return
        }
        status = .loading
        do {
            let (latitude, longitude, name) = try await coordinates()
            let data = try await fetcher.data(from: OpenMeteo.forecastURL(latitude: latitude, longitude: longitude))
            forecast = try OpenMeteo.decodeForecast(data, place: name)
            status = .ready
            save()
        } catch LocationError.denied, LocationError.unavailable {
            status = .needsPlace
        } catch is CancellationError {
            status = forecast == nil ? .idle : .ready
        } catch {
            Log.app.notice("Weather unavailable: \(error.localizedDescription, privacy: .public)")
            // A slightly old forecast beats none.
            status = forecast == nil ? .failed : .ready
        }
    }

    private func coordinates() async throws -> (Double, Double, String?) {
        switch source {
        case let .place(place):
            return (place.latitude, place.longitude, place.name)
        case .here:
            let coordinate = try await locator.approximateLocation()
            return (coordinate.latitude, coordinate.longitude, nil)
        }
    }

    private func isFresh(_ forecast: DayForecast) -> Bool {
        Date.now.timeIntervalSince(forecast.fetchedAt) < Self.maxAge
            && CalendarDay(forecast.fetchedAt) == .today()
    }

    // MARK: Places

    /// Cities matching what you typed, for when location is off.
    func search(_ query: String) async throws -> [OpenMeteo.Place] {
        guard let url = OpenMeteo.searchURL(for: query) else { return [] }
        return try await OpenMeteo.decodePlaces(fetcher.data(from: url))
    }

    func choose(_ place: OpenMeteo.Place) async {
        source = .place(place)
        forecast = nil
        save()
        await refresh(force: true)
    }

    func useCurrentLocation() async {
        source = .here
        forecast = nil
        save()
        await refresh(force: true)
    }

    // MARK: Persistence

    private nonisolated struct Stored: Codable {
        var source: Source
        var forecast: DayForecast?
    }

    private func save() {
        guard !isDemo, let data = try? JSONEncoder().encode(Stored(source: source, forecast: forecast)) else { return }
        defaults.set(data, forKey: Self.storageKey)
    }

    private func restore() {
        guard !isDemo,
              let data = defaults.data(forKey: Self.storageKey),
              let stored = try? JSONDecoder().decode(Stored.self, from: data)
        else { return }
        source = stored.source
        forecast = stored.forecast
        if forecast != nil { status = .ready }
    }

    /// Forgets the chosen city and cached forecast (sign-out).
    func reset() {
        refreshTask?.cancel()
        refreshTask = nil
        defaults.removeObject(forKey: Self.storageKey)
        forecast = nil
        source = .here
        status = .idle
    }

    // MARK: Demo

    /// A cool morning that warms, turns wet in the afternoon and cools again
    /// by night: enough to show the layer logic and the rain note without a
    /// network, whenever in the day you open it.
    static func demoForecast(now: Date, calendar: Calendar = .current) -> DayForecast {
        let start = CalendarDay(now, calendar: calendar).startDate(in: calendar)
        let hours = (0..<24).map { hour in
            let warming = max(0, min(1, Double(hour - 7) / 7))
            let cooling = max(0, min(1, Double(hour - 17) / 5))
            let feels = 6 + 5 * warming - 3 * cooling
            return HourlyForecast(
                time: start.addingTimeInterval(Double(hour) * 3600),
                temperatureC: feels + 1.5,
                apparentC: feels,
                precipitationProbability: hour >= 15 ? 70 : 10,
                weatherCode: hour >= 15 ? 61 : 3,
                windKph: 14
            )
        }
        return DayForecast(place: "Demo", hours: hours, fetchedAt: now)
    }
}

// MARK: - Seams

/// Fetches a URL's body. `URLSession` in the app, a stub in tests.
protocol WeatherFetching: Sendable {
    func data(from url: URL) async throws -> Data
}

nonisolated enum WeatherFetchError: Error {
    case status(Int)
}

extension URLSession: WeatherFetching {
    nonisolated func data(from url: URL) async throws -> Data {
        var request = URLRequest(url: url, timeoutInterval: 15)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, response) = try await data(for: request)
        if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            throw WeatherFetchError.status(http.statusCode)
        }
        return data
    }
}

nonisolated enum LocationError: Error {
    case denied
    case unavailable
}

/// Where you are, roughly.
@MainActor
protocol Locating {
    func approximateLocation() async throws -> CLLocationCoordinate2D
}

/// Core Location, asking for when-in-use access the first time. Info.plist
/// sets `NSLocationDefaultAccuracyReduced`, so iOS offers approximate location:
/// a forecast needs nothing finer.
struct DeviceLocator: Locating {
    func approximateLocation() async throws -> CLLocationCoordinate2D {
        // Keeps the authorization request alive while we wait for a fix.
        let session = CLServiceSession(authorization: .whenInUse)
        defer { session.invalidate() }
        return try await withThrowingTaskGroup(of: CLLocationCoordinate2D.self) { group in
            group.addTask {
                for try await update in CLLocationUpdate.liveUpdates() {
                    if update.authorizationDenied || update.authorizationDeniedGlobally || update.authorizationRestricted {
                        throw LocationError.denied
                    }
                    if let location = update.location { return location.coordinate }
                }
                throw LocationError.unavailable
            }
            group.addTask {
                try await Task.sleep(for: .seconds(12))
                throw LocationError.unavailable
            }
            defer { group.cancelAll() }
            guard let coordinate = try await group.next() else { throw LocationError.unavailable }
            return coordinate
        }
    }
}
