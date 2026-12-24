import Foundation
import GuapoCore
import Observation
import OSLog

/// Today: three looks for the day you described, from the stylist model.
///
/// The phone narrows the closet first (clean, weather-appropriate, inside the
/// occasion's formality), the model picks and explains outfits from what's
/// left, and the phone checks and reranks its answer. Offline, or when the
/// model can't answer, the on-phone stylist builds the looks instead and the
/// screen says so. Today's looks and choices are remembered until tomorrow.
@Observable
final class TodayModel {
    enum Phase: Equatable {
        case idle
        case styling
        case ready
    }

    /// What you asked for.
    private(set) var occasion: Occasion = .everyday
    /// A dress code or vibe in your words: "cocktail", "old money but not try-hard".
    private(set) var request: String?
    private(set) var comfort = false
    private(set) var rediscover = false
    /// "Build around this": every look includes it.
    private(set) var pinned: UUID?

    /// What came back.
    private(set) var looks: [StyledLook] = []
    /// The look on screen.
    var selection = 0 {
        didSet { if selection != oldValue { save() } }
    }

    private(set) var phase: Phase = .idle
    /// How the stylist understood your words, for the line under the look.
    private(set) var readAs: String?
    /// Why these looks came from the phone, when they did.
    private(set) var note: String?
    /// The forecast the looks were built for, to notice when it turns.
    private(set) var builtFor: WeatherBrief?
    private(set) var relaxed: Set<CandidatePool.Relaxation> = []
    private(set) var day: CalendarDay = .today()
    /// The look you logged today, if any.
    private(set) var worn: Look?
    private(set) var isLogging = false
    private(set) var nudgeDismissed = false

    @ObservationIgnored private let closet: ClosetStore
    @ObservationIgnored private let backend: any ClosetBackend
    @ObservationIgnored private let profile: FitProfileStore
    @ObservationIgnored private let weather: WeatherService
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private var userID: UUID?
    @ObservationIgnored private var styleTask: Task<Void, Never>?
    /// Concrete (not `any RandomNumberGenerator`): seedable for tests, and it
    /// sidesteps a Swift 6.4 compiler crash when opening an existential inout.
    @ObservationIgnored private var generator: SeededGenerator

    init(
        closet: ClosetStore,
        backend: any ClosetBackend,
        profile: FitProfileStore,
        weather: WeatherService,
        defaults: UserDefaults = .standard,
        seed: UInt64 = .random(in: .min ... .max)
    ) {
        self.closet = closet
        self.backend = backend
        self.profile = profile
        self.weather = weather
        self.defaults = defaults
        generator = SeededGenerator(seed: seed)
    }

    // MARK: Derived

    var context: StyleContext {
        StyleContext(
            occasion: occasion,
            request: request,
            comfort: comfort,
            rediscover: rediscover,
            pinned: pinned,
            weather: weather.brief
        )
    }

    /// The closet narrowed for today. Cheap: a pass over the closet.
    var pool: CandidatePool {
        pool(for: context)
    }

    func pool(for context: StyleContext) -> CandidatePool {
        CandidatePool(items: closet.items, stats: closet.stats, today: day, context: context, profile: profile.profile)
    }

    var current: StyledLook? {
        looks.indices.contains(selection) ? looks[selection] : nil
    }

    /// The current look's pieces by slot, skipping anything deleted since.
    var pieces: [OutfitSlot: Item] {
        pieces(of: current?.look ?? Look())
    }

    func pieces(of look: Look) -> [OutfitSlot: Item] {
        var result: [OutfitSlot: Item] = [:]
        for slot in look.filledSlots {
            if let id = look[slot], let item = closet.item(id) { result[slot] = item }
        }
        return result
    }

    var wornToday: Bool { worn != nil && current?.look == worn }

    var canBuildLook: Bool { pool.canMakeLook }

    var pinnedItem: Item? { pinned.flatMap(closet.item) }

    /// The stage label for the piece that has waited longest, if it's stale.
    var staleTag: FlatLayView.Tag? {
        guard let look = current?.look else { return nil }
        return tag(for: look)
    }

    func tag(for look: Look) -> FlatLayView.Tag? {
        let narrative = closet.lookBuilder(today: day).narrative(for: look)
        guard let piece = narrative.longestWaiting else { return nil }
        let everWorn = closet.stats(for: piece.id)?.lastWornOn != nil
        return FlatLayView.Tag(
            text: Copy.staleTag(for: piece, idleDays: narrative.longestWaitingDays, everWorn: everWorn),
            slot: look.filledSlots.first { look[$0] == piece.id } ?? piece.category.slot
        )
    }

    /// When the forecast turned colder or wetter since the looks were built:
    /// the layer to add (or the warmer one to swap in).
    var weatherNudge: Item? {
        guard !nudgeDismissed, !wornToday, let built = builtFor, let now = weather.brief,
              now.calls(forChangeFrom: built), let look = current?.look
        else { return nil }
        return LocalStylist(pool: pool).layer(for: look)
    }

    /// Ranked replacements for one slot, the rest of the look held in place.
    func swapOptions(for slot: OutfitSlot) -> [SwapOption] {
        guard let look = current?.look else { return [] }
        return LocalStylist(pool: pool).swapOptions(for: slot, in: look)
    }

    /// Every clean piece for the slot, including ones today's filters left out
    /// (a hoodie for an interview): your call overrides the stylist's.
    func allOptions(for slot: OutfitSlot) -> [Item] {
        guard let look = current?.look else { return [] }
        return closet.lookBuilder(today: day).swapOptions(for: slot, in: look)
    }

    /// Slots the current look could add: outerwear, a layer over the top, or an
    /// accessory, when the closet has one.
    var addableSlots: [OutfitSlot] {
        guard let look = current?.look else { return [] }
        let pool = pool
        return [OutfitSlot.shoes, .outerwear, .layer, .accessory].filter { look[$0] == nil && !pool.candidates(for: $0).isEmpty }
    }

    // MARK: Lifecycle

    func activate(for userID: UUID) {
        self.userID = userID
        day = .today()
        restore()
    }

    func reset() {
        styleTask?.cancel()
        styleTask = nil
        if let userID { defaults.removeObject(forKey: Self.storageKey(userID)) }
        userID = nil
        looks = []
        selection = 0
        worn = nil
        phase = .idle
        resetDayChoices()
        rediscover = false
    }

    /// Call when the app returns to the foreground: a new day gets new looks.
    func checkForNewDay() {
        let now = CalendarDay.today()
        guard now != day else { return }
        day = now
        looks = []
        selection = 0
        worn = nil
        resetDayChoices()
        closetDidChange()
    }

    private func resetDayChoices() {
        occasion = .everyday
        request = nil
        comfort = false
        pinned = nil
        readAs = nil
        note = nil
        builtFor = nil
        relaxed = []
        nudgeDismissed = false
    }

    /// Styles the day once items arrive, and keeps the looks valid as the
    /// closet changes: a piece that goes in the wash or is deleted is replaced
    /// in kind on the phone, so the rest of a look stays put and the stylist
    /// isn't asked again for a small change.
    func closetDidChange() {
        guard userID != nil else { return }
        if let pinned, closet.item(pinned)?.isAvailable != true { self.pinned = nil }
        guard !looks.isEmpty else {
            if phase != .styling, canBuildLook { restyle() }
            return
        }
        let repaired = repairedLooks()
        if repaired.isEmpty {
            looks = []
            if canBuildLook { restyle() }
        } else if repaired != looks {
            looks = repaired
            selection = min(selection, looks.count - 1)
        }
        save()
    }

    private func repairedLooks() -> [StyledLook] {
        let stylist = LocalStylist(pool: pool)
        let existing = Set(closet.items.map(\.id))
        let available = Set(closet.items.filter(\.isAvailable).map(\.id))
        var repaired: [StyledLook] = []
        for styled in looks {
            if styled.look == worn {
                // Once worn, a look is a record: washing those pieces is
                // expected afterwards, and only deleted pieces drop out.
                let kept = styled.look.pruned(keeping: existing)
                if kept != styled.look { worn = kept }
                if Self.hasBase(kept) { repaired.append(kept == styled.look ? styled : stylist.restyled(styled, as: kept)) }
                continue
            }
            var next = styled.look.pruned(keeping: available)
            guard next != styled.look else {
                repaired.append(styled)
                continue
            }
            for slot in styled.look.filledSlots where next[slot] == nil {
                next.set(stylist.swapOptions(for: slot, in: next).first?.item.id, for: slot)
            }
            if Self.hasBase(next) { repaired.append(stylist.restyled(styled, as: next)) }
        }
        return repaired
    }

    private static func hasBase(_ look: Look) -> Bool {
        look[.fullBody] != nil || (look[.top] != nil && look[.bottom] != nil)
    }

    // MARK: Intents

    func setOccasion(_ occasion: Occasion) {
        guard occasion != self.occasion else { return }
        self.occasion = occasion
        restyle()
    }

    /// Your own words; empty clears them.
    func setRequest(_ text: String) {
        let cleaned = StyleContext.clean(text)
        guard cleaned != request else { return }
        request = cleaned
        restyle()
    }

    func toggleComfort() {
        comfort.toggle()
        restyle()
    }

    func toggleRediscover() {
        rediscover.toggle()
        restyle()
    }

    /// "Build a look around this": styles the day around one piece.
    func pin(_ item: Item) {
        pinned = item.id
        restyle()
    }

    func unpin() {
        guard pinned != nil else { return }
        pinned = nil
        restyle()
    }

    /// Three more looks for the same day.
    func shuffle() {
        restyle(avoiding: looks.map(\.look))
    }

    /// Swap sheet result. Nil removes an optional piece (outerwear, layer, accessory).
    func swap(_ slot: OutfitSlot, to item: Item?) {
        guard let styled = current else { return }
        let next = styled.look.setting(item?.id, for: slot)
        looks[selection] = LocalStylist(pool: pool).restyled(styled, as: next)
        save()
    }

    /// Adds the layer the weather turn calls for.
    func applyWeatherNudge() {
        guard let layer = weatherNudge else { return }
        swap(.outerwear, to: layer)
        builtFor = weather.brief
        save()
    }

    func dismissWeatherNudge() {
        nudgeDismissed = true
        save()
    }

    /// An inspo match you chose to wear: it goes first.
    func adopt(_ styled: StyledLook) {
        looks.removeAll { $0.look == styled.look }
        looks.insert(styled, at: 0)
        looks = Array(looks.prefix(4))
        selection = 0
        phase = .ready
        save()
    }

    func wear() async throws {
        guard let styled = current, !styled.look.isEmpty, !isLogging else { return }
        isLogging = true
        defer { isLogging = false }
        let meta = OutfitMeta(
            occasion: occasion,
            name: styled.name,
            reason: styled.reason,
            generated: true,
            weather: (builtFor ?? weather.brief).map(WeatherWire.init)
        )
        try await closet.logWear(styled.look.itemIDs, on: day, meta: meta)
        // Swapped or restyled while it saved: what's on screen now wasn't logged.
        guard current?.look == styled.look else { return }
        worn = styled.look
        save()
    }

    // MARK: Styling

    /// Asks again with the current choices, cancelling a request in flight.
    func restyle(avoiding previous: [Look] = []) {
        styleTask?.cancel()
        styleTask = Task { await style(avoiding: previous) }
    }

    /// Waits for styling in progress (tests, and pull to refresh).
    func waitForStyling() async {
        await styleTask?.value
    }

    private func style(avoiding previous: [Look]) async {
        guard let userID else { return }
        phase = .styling
        await weather.prepare()
        guard !Task.isCancelled else { return }

        let pool = pool
        guard pool.canMakeLook else {
            finish(with: [], pool: pool, readAs: nil, note: nil)
            return
        }
        let stylist = LocalStylist(pool: pool)
        let request = StyleRequest(mode: .outfits, count: 3, pool: pool, profile: profile.profile)
        var styled: [StyledLook] = []
        var readAs: String?
        var note: String?
        do {
            let response = try await backend.style(request)
            styled = request.looks(from: response, stylist: stylist)
            readAs = pool.context.request == nil ? nil : response.readAs.flatMap(Copy.readAs)
            if styled.isEmpty { note = Copy.stylistMissedNote }
        } catch {
            guard !Task.isCancelled, !(error is CancellationError) else { return }
            Log.app.notice("Stylist unavailable: \(String(describing: error), privacy: .public)")
            note = Copy.fallbackNote(for: error)
        }
        guard !Task.isCancelled, self.userID == userID else { return }
        styled = stylist.recommendations(from: styled, avoiding: previous, using: &generator)
        finish(with: styled, pool: pool, readAs: readAs, note: note)
    }

    private func finish(with styled: [StyledLook], pool: CandidatePool, readAs: String?, note: String?) {
        looks = styled
        selection = 0
        self.readAs = readAs
        self.note = note
        relaxed = pool.relaxed
        builtFor = pool.context.weather
        nudgeDismissed = false
        phase = .ready
        save()
    }

    // MARK: Persistence

    private nonisolated struct Stored: Codable {
        var day: CalendarDay
        var looks: [StyledLook]
        var selection: Int
        var worn: Look?
        var occasion: Occasion
        var request: String?
        var comfort: Bool
        var rediscover: Bool
        var pinned: UUID?
        var readAs: String?
        var note: String?
        var builtFor: WeatherBrief?
        var nudgeDismissed: Bool
    }

    private static func storageKey(_ userID: UUID) -> String {
        // v1 stores styled sets; v0's single look under the old key is ignored.
        "guapo.today.v1.\(userID.lowercasedString)"
    }

    private func save() {
        guard let userID else { return }
        let stored = Stored(
            day: day,
            looks: looks,
            selection: selection,
            worn: worn,
            occasion: occasion,
            request: request,
            comfort: comfort,
            rediscover: rediscover,
            pinned: pinned,
            readAs: readAs,
            note: note,
            builtFor: builtFor,
            nudgeDismissed: nudgeDismissed
        )
        if let data = try? JSONEncoder().encode(stored) {
            defaults.set(data, forKey: Self.storageKey(userID))
        }
    }

    private func restore() {
        guard let userID,
              let data = defaults.data(forKey: Self.storageKey(userID)),
              let stored = try? JSONDecoder().decode(Stored.self, from: data)
        else { return }
        rediscover = stored.rediscover
        // Yesterday's looks and plans are gone; the Rediscover habit carries over.
        guard stored.day == day else { return }
        looks = stored.looks
        selection = min(max(0, stored.selection), max(0, looks.count - 1))
        worn = stored.worn
        occasion = stored.occasion
        request = stored.request
        comfort = stored.comfort
        pinned = stored.pinned
        readAs = stored.readAs
        note = stored.note
        builtFor = stored.builtFor
        nudgeDismissed = stored.nudgeDismissed
        if !looks.isEmpty { phase = .ready }
    }
}
