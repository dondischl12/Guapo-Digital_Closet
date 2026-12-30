import Foundation

/// One hour of forecast, in the units the rubric reasons in.
public struct HourlyForecast: Codable, Hashable, Sendable {
    public let time: Date
    public let temperatureC: Double
    /// "Feels like": what clothing has to answer to.
    public let apparentC: Double
    /// 0–100.
    public let precipitationProbability: Int
    /// WMO weather code, as Open-Meteo reports it.
    public let weatherCode: Int
    public let windKph: Double

    public init(
        time: Date,
        temperatureC: Double,
        apparentC: Double,
        precipitationProbability: Int,
        weatherCode: Int,
        windKph: Double
    ) {
        self.time = time
        self.temperatureC = temperatureC
        self.apparentC = apparentC
        self.precipitationProbability = precipitationProbability
        self.weatherCode = weatherCode
        self.windKph = windKph
    }

    /// Rain, drizzle, snow, showers or thunder (WMO codes 51–99).
    public var isWetCode: Bool { (51...99).contains(weatherCode) }
}

/// A day's hourly forecast for one place.
public struct DayForecast: Codable, Hashable, Sendable {
    public let place: String?
    public let hours: [HourlyForecast]
    public let fetchedAt: Date

    public init(place: String?, hours: [HourlyForecast], fetchedAt: Date) {
        self.place = place
        self.hours = hours.sorted { $0.time < $1.time }
        self.fetchedAt = fetchedAt
    }

    /// The hours you'll be out in: from now (or 8 am) until 10 pm on `day`.
    /// Falls back to the whole day if that window is empty (late at night).
    public func wakingHours(on day: CalendarDay, now: Date, calendar: Calendar = .current) -> [HourlyForecast] {
        let start = max(now.addingTimeInterval(-3600), day.startDate(in: calendar).addingTimeInterval(8 * 3600))
        let end = day.startDate(in: calendar).addingTimeInterval(22 * 3600)
        let window = hours.filter { $0.time >= start && $0.time <= end }
        if !window.isEmpty { return window }
        return hours.filter { CalendarDay($0.time, calendar: calendar) == day }
    }

    public func brief(on day: CalendarDay, now: Date = .now, calendar: Calendar = .current) -> WeatherBrief? {
        WeatherBrief(hours: wakingHours(on: day, now: now, calendar: calendar), calendar: calendar)
    }
}

/// What the day's weather asks of an outfit, boiled down from the hourly forecast.
public struct WeatherBrief: Codable, Hashable, Sendable {
    /// Lowest and highest "feels like" over the hours you'll be out.
    public let lowC: Double
    public let highC: Double
    public let wet: Bool
    public let windy: Bool
    /// When rain (or snow) becomes likely, if it isn't already.
    public let wetFrom: Date?
    /// "6–11° · rain likely from 3 pm"
    public let summary: String

    public static let windyKph = 30.0
    public static let wetProbability = 50

    public init(lowC: Double, highC: Double, wet: Bool, windy: Bool, wetFrom: Date?, summary: String) {
        self.lowC = lowC
        self.highC = highC
        self.wet = wet
        self.windy = windy
        self.wetFrom = wetFrom
        self.summary = summary
    }

    public init?(hours: [HourlyForecast], calendar: Calendar = .current) {
        guard let first = hours.first else { return nil }
        let feels = hours.map(\.apparentC)
        let low = feels.min() ?? first.apparentC
        let high = feels.max() ?? first.apparentC
        let wetHour = hours.first { $0.precipitationProbability >= Self.wetProbability || $0.isWetCode }
        let windy = hours.contains { $0.windKph >= Self.windyKph }
        let isSnow = hours.contains { (71...77).contains($0.weatherCode) || (85...86).contains($0.weatherCode) }

        var parts = [Self.rangeLabel(low: low, high: high)]
        if let wetHour {
            let what = isSnow ? "snow" : "rain"
            if wetHour.time == first.time {
                parts.append("\(what) likely")
            } else {
                parts.append("\(what) likely from \(Self.hourLabel(wetHour.time, calendar: calendar))")
            }
        }
        if windy { parts.append("windy") }

        self.init(
            lowC: low,
            highC: high,
            wet: wetHour != nil,
            windy: windy,
            wetFrom: wetHour.flatMap { $0.time == first.time ? nil : $0.time },
            summary: parts.joined(separator: " · ")
        )
    }

    /// "6–11°", or "11°" when the day holds steady.
    public var rangeLabel: String {
        Self.rangeLabel(low: lowC, high: highC)
    }

    static func rangeLabel(low: Double, high: Double) -> String {
        let (low, high) = (Int(low.rounded()), Int(high.rounded()))
        return low == high ? "\(low)°" : "\(low)–\(high)°"
    }

    /// "3 pm", in the forecast's calendar, without minutes.
    static func hourLabel(_ date: Date, calendar: Calendar) -> String {
        let hour = calendar.component(.hour, from: date)
        switch hour {
        case 0: return "midnight"
        case 12: return "noon"
        case 1..<12: return "\(hour) am"
        default: return "\(hour - 12) pm"
        }
    }

    // MARK: What it asks of an outfit

    /// The day calls for a layer over the top.
    public var needsLayer: Bool { lowC < 15 || (wet && lowC < 20) }

    /// Warmth (1–5) the layer should have, when one is needed.
    public var layerWarmth: ClosedRange<Int> {
        switch lowC {
        case ..<1: 4...5
        case ..<7: 3...4
        case ..<12: 2...3
        default: 1...2
        }
    }

    /// Outerwear is optional in cool weather. Heavy winter pieces stay available for manual swaps.
    func allowsJacket(_ item: Item) -> Bool {
        let warmth = item.warmth ?? 3
        if lowC >= 22, !wet { return false }
        if warmth >= 5 { return lowC < 3 }
        if warmth >= 4 { return lowC < 11 }
        if lowC >= 7, item.warmth == nil, OutfitRubric.mentions(item, any: ["overcoat", "parka", "down puffer"]) { return false }
        return lowC < 16 || warmth <= 2
    }

    /// Too warm for anything heavier than this on top.
    public var maxTopWarmth: Int {
        switch lowC {
        case 24...: 2
        case 18...: 3
        default: 5
        }
    }

    /// Too cold for anything lighter than this on top, with no layer over it.
    public var minTopWarmthWithoutLayer: Int {
        switch lowC {
        case ..<8: 4
        case ..<15: 3
        case ..<20: 2
        default: 1
        }
    }

    /// Whether this forecast changes what you should wear compared with the
    /// one a look was built for: colder by 4° or more, or rain that wasn't there.
    public func calls(forChangeFrom earlier: WeatherBrief) -> Bool {
        lowC <= earlier.lowC - 4 || (wet && !earlier.wet) || (needsLayer && !earlier.needsLayer)
    }
}
