import Foundation
import GuapoCore
import Observation
import OSLog

/// Today's look: built by hand from your closet (v0), biased toward pieces
/// you haven't worn lately. One look per day, remembered across launches.
@Observable
final class TodayModel {
    private(set) var look = Look()
    private(set) var day: CalendarDay = .today()
    private(set) var rediscover = false
    private(set) var includeLayer: Bool
    private(set) var includeAccessory = false
    private(set) var wornToday = false
    private(set) var isLogging = false

    @ObservationIgnored private let closet: ClosetStore
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private var userID: UUID?
    /// Concrete (not `any RandomNumberGenerator`): seedable for tests, and it
    /// sidesteps a Swift 6.4 compiler crash when opening an existential inout.
    @ObservationIgnored private var generator: SeededGenerator

    init(closet: ClosetStore, defaults: UserDefaults = .standard, seed: UInt64 = .random(in: .min ... .max)) {
        self.closet = closet
        self.defaults = defaults
        generator = SeededGenerator(seed: seed)
        let season = Season.current(for: .today())
        includeLayer = season == .fall || season == .winter
    }

    // MARK: Derived

    var builder: LookBuilder { closet.lookBuilder(today: day) }

    /// The look's items by slot, skipping anything deleted since.
    var pieces: [OutfitSlot: Item] {
        var result: [OutfitSlot: Item] = [:]
        for slot in look.filledSlots {
            if let item = closet.item(look[slot]!) { result[slot] = item }
        }
        return result
    }

    var narrative: LookBuilder.Narrative { builder.narrative(for: look) }

    var name: (lead: String, emphasis: String) { Copy.lookName(for: Array(pieces.values)) }

    var reason: String { Copy.reason(for: narrative, today: day) }

    /// The stage label for the piece that has waited longest, if it's stale.
    var staleTag: FlatLayView.Tag? {
        guard let piece = narrative.longestWaiting else { return nil }
        let everWorn = closet.stats(for: piece.id)?.lastWornOn != nil
        return FlatLayView.Tag(
            text: Copy.staleTag(for: piece, idleDays: narrative.longestWaitingDays, everWorn: everWorn),
            slot: piece.category.slot
        )
    }

    var canBuildLook: Bool { !builder.availableSlots.isDisjoint(with: [.top, .bottom, .fullBody]) }
    var hasAccessories: Bool { builder.availableSlots.contains(.accessory) }
    var hasOuterwear: Bool { builder.availableSlots.contains(.outerwear) }

    // MARK: Lifecycle

    func activate(for userID: UUID) {
        self.userID = userID
        day = .today()
        restore()
    }

    func reset() {
        if let userID { defaults.removeObject(forKey: Self.storageKey(userID)) }
        userID = nil
        look = Look()
        wornToday = false
        rediscover = false
        includeAccessory = false
    }

    /// Call when the app returns to the foreground: a new day gets a new look.
    func checkForNewDay() {
        let now = CalendarDay.today()
        guard now != day else { return }
        day = now
        look = Look()
        wornToday = false
        closetDidChange()
    }

    /// Keeps the look valid as the closet changes and builds the first look
    /// once items arrive. A piece that goes in the wash or is deleted is
    /// replaced in kind, so the rest of a look you've tuned stays put.
    func closetDidChange() {
        guard userID != nil else { return }
        if wornToday {
            // Once worn, today's look is a record, and washing those pieces
            // afterwards is expected: only deleted pieces drop out.
            let kept = look.pruned(keeping: Set(closet.items.map(\.id)))
            if kept != look { look = kept; save() }
            return
        }
        let available = Set(closet.items.filter(\.isAvailable).map(\.id))
        var next = look.pruned(keeping: available)
        for slot in look.filledSlots where next[slot] == nil {
            next.set(builder.suggestPiece(for: slot, excluding: Set(next.itemIDs), using: &generator)?.id, for: slot)
        }
        let lostBase = Self.baseSlots.contains { look[$0] != nil && next[$0] == nil }
        let hasBase = Self.baseSlots.contains { next[$0] != nil }
        if lostBase || !hasBase, canBuildLook {
            suggest()
        } else if next != look {
            look = next
            save()
        }
    }

    /// A look needs one of these to be a look.
    private static let baseSlots: [OutfitSlot] = [.fullBody, .top, .bottom]

    // MARK: Intents

    func shuffle() {
        suggest()
    }

    func toggleRediscover() {
        rediscover.toggle()
        suggest()
    }

    func toggleLayer() {
        includeLayer.toggle()
        if includeLayer {
            look.set(builder.suggestPiece(for: .outerwear, using: &generator)?.id, for: .outerwear)
        } else {
            look.set(nil, for: .outerwear)
        }
        didEditLook()
    }

    func toggleAccessory() {
        includeAccessory.toggle()
        if includeAccessory {
            look.set(builder.suggestPiece(for: .accessory, using: &generator)?.id, for: .accessory)
        } else {
            look.set(nil, for: .accessory)
        }
        didEditLook()
    }

    /// Swap sheet result. Nil removes an optional piece (layer, shoes, accessory).
    func swap(_ slot: OutfitSlot, to item: Item?) {
        look.set(item?.id, for: slot)
        if slot == .outerwear { includeLayer = item != nil }
        if slot == .accessory { includeAccessory = item != nil }
        didEditLook()
    }

    func wear() async throws {
        guard !look.isEmpty, !isLogging else { return }
        isLogging = true
        defer { isLogging = false }
        let logged = look
        try await closet.logWear(logged.itemIDs, on: day)
        // Shuffled or swapped while it saved: what's on screen now wasn't logged.
        guard look == logged else { return }
        wornToday = true
        save()
    }

    // MARK: Private

    private func suggest() {
        var next = builder.suggest(rediscover: rediscover, includeOuterwear: includeLayer, using: &generator)
        if includeAccessory {
            next.set(builder.suggestPiece(for: .accessory, using: &generator)?.id, for: .accessory)
        }
        // Avoid handing back the exact same look on shuffle when there's any alternative.
        if next == look, !look.isEmpty {
            next = builder.suggest(rediscover: rediscover, includeOuterwear: includeLayer, using: &generator)
        }
        look = next
        didEditLook()
    }

    private func didEditLook() {
        wornToday = false
        save()
    }

    // MARK: Persistence

    private nonisolated struct Stored: Codable {
        var day: CalendarDay
        var pieces: [String: UUID]
        var worn: Bool
        var rediscover: Bool
        var includeLayer: Bool
        var includeAccessory: Bool
    }

    private static func storageKey(_ userID: UUID) -> String {
        "guapo.today.\(userID.lowercasedString)"
    }

    private func save() {
        guard let userID else { return }
        let stored = Stored(
            day: day,
            pieces: Dictionary(uniqueKeysWithValues: look.filledSlots.compactMap { slot in look[slot].map { (slot.rawValue, $0) } }),
            worn: wornToday,
            rediscover: rediscover,
            includeLayer: includeLayer,
            includeAccessory: includeAccessory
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
        includeAccessory = stored.includeAccessory
        // Yesterday's look is gone, but the preferences carry over.
        guard stored.day == day else { return }
        includeLayer = stored.includeLayer
        var restored = Look()
        for (raw, id) in stored.pieces {
            if let slot = OutfitSlot(rawValue: raw) { restored.set(id, for: slot) }
        }
        look = restored
        wornToday = stored.worn
    }
}
