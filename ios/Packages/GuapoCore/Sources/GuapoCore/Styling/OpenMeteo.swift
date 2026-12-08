import Foundation

/// Open-Meteo (https://open-meteo.com): free forecasts with no API key, so
/// the app calls it directly. This file only builds URLs and decodes answers;
/// the app does the networking.
public enum OpenMeteo {
    /// Coordinates are rounded to about a kilometre before they leave the
    /// phone: plenty for a forecast, less precise than where you are.
    public static func forecastURL(latitude: Double, longitude: Double) -> URL {
        var components = URLComponents(string: "https://api.open-meteo.com/v1/forecast")!
        components.queryItems = [
            URLQueryItem(name: "latitude", value: rounded(latitude)),
            URLQueryItem(name: "longitude", value: rounded(longitude)),
            URLQueryItem(
                name: "hourly",
                value: "temperature_2m,apparent_temperature,precipitation_probability,weather_code,wind_speed_10m"
            ),
            URLQueryItem(name: "forecast_days", value: "2"),
            URLQueryItem(name: "timeformat", value: "unixtime"),
            URLQueryItem(name: "timezone", value: "auto"),
        ]
        return components.url!
    }

    public static func searchURL(for query: String) -> URL? {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= 2 else { return nil }
        var components = URLComponents(string: "https://geocoding-api.open-meteo.com/v1/search")!
        components.percentEncodedQueryItems = [
            URLQueryItem(name: "name", value: queryEncoded(trimmed)),
            URLQueryItem(name: "count", value: "6"),
            URLQueryItem(name: "language", value: "en"),
            URLQueryItem(name: "format", value: "json"),
        ]
        return components.url
    }

    private static func rounded(_ value: Double) -> String {
        String(format: "%.2f", value)
    }

    /// What `URLComponents.queryItems` leaves readable, minus "+": servers
    /// read a bare "+" in a query as a space, so "1+1" would arrive as "1 1".
    private static let queryValueAllowed: CharacterSet = {
        var allowed = CharacterSet.urlQueryAllowed
        allowed.remove(charactersIn: "&=+")
        return allowed
    }()

    /// A query value encoded as `URLComponents` writes it, except that "+"
    /// becomes "%2B" (as the website's `open-meteo.ts` does).
    static func queryEncoded(_ value: String) -> String {
        // Only fails on invalid Unicode, which a Swift String can't hold.
        value.addingPercentEncoding(withAllowedCharacters: queryValueAllowed) ?? ""
    }

    // MARK: Forecast

    private struct ForecastBody: Decodable {
        let hourly: HourlyBody
    }

    /// Parallel arrays, one entry per hour. Any reading can be null.
    private struct HourlyBody: Decodable {
        let time: [Double]
        let temperature: [Double?]
        let apparent: [Double?]
        let precipitation: [Int?]
        let weatherCode: [Int?]
        let wind: [Double?]

        enum CodingKeys: String, CodingKey {
            case time
            case temperature = "temperature_2m"
            case apparent = "apparent_temperature"
            case precipitation = "precipitation_probability"
            case weatherCode = "weather_code"
            case wind = "wind_speed_10m"
        }
    }

    /// The reading at `index`, or nil when it's null or the array is short.
    private static func reading<T>(_ values: [T?], _ index: Int) -> T? {
        values.indices.contains(index) ? values[index] : nil
    }

    /// Decodes a forecast answer. Hours with missing readings are skipped.
    public static func decodeForecast(_ data: Data, place: String?, fetchedAt: Date = .now) throws -> DayForecast {
        let body = try JSONDecoder().decode(ForecastBody.self, from: data)
        let hourly = body.hourly
        var hours: [HourlyForecast] = []
        for index in hourly.time.indices {
            guard let temperature = reading(hourly.temperature, index) else { continue }
            hours.append(HourlyForecast(
                time: Date(timeIntervalSince1970: hourly.time[index]),
                temperatureC: temperature,
                apparentC: reading(hourly.apparent, index) ?? temperature,
                precipitationProbability: reading(hourly.precipitation, index) ?? 0,
                weatherCode: reading(hourly.weatherCode, index) ?? 0,
                windKph: reading(hourly.wind, index) ?? 0
            ))
        }
        return DayForecast(place: place, hours: hours, fetchedAt: fetchedAt)
    }

    // MARK: Places

    public struct Place: Codable, Hashable, Sendable, Identifiable {
        public let name: String
        public let region: String?
        public let country: String?
        public let latitude: Double
        public let longitude: Double

        public init(name: String, region: String?, country: String?, latitude: Double, longitude: Double) {
            self.name = name
            self.region = region
            self.country = country
            self.latitude = latitude
            self.longitude = longitude
        }

        public var id: String { "\(name)|\(latitude)|\(longitude)" }

        /// "Boston, Massachusetts"
        public var label: String {
            [name, region ?? country].compactMap(\.self).joined(separator: ", ")
        }
    }

    private struct SearchBody: Decodable {
        struct Result: Decodable {
            let name: String
            let latitude: Double
            let longitude: Double
            let country: String?
            let admin1: String?
        }

        let results: [Result]?
    }

    public static func decodePlaces(_ data: Data) throws -> [Place] {
        let body = try JSONDecoder().decode(SearchBody.self, from: data)
        return (body.results ?? []).map {
            Place(name: $0.name, region: $0.admin1, country: $0.country, latitude: $0.latitude, longitude: $0.longitude)
        }
    }
}
