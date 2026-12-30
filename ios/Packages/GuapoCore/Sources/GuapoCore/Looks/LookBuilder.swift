import Foundation

/// v0's hand-built looks: no AI, just your closet, biased toward pieces you
/// haven't worn lately. v1 swaps `suggest` for LLM-generated outfits; the
/// candidates, swap options and narrative stay.
public struct LookBuilder: Sendable {
    public let items: [Item]
    public let stats: [UUID: WearStats]
    public let today: CalendarDay
    public let calendar: Calendar

    private let idle: [UUID: Int]
    /// Each piece's slot, with mid layers over a base top when there is one (see `Layering`).
    private let slots: [UUID: OutfitSlot]

    public init(items: [Item], stats: [UUID: WearStats], today: CalendarDay, calendar: Calendar = .current) {
        self.items = items
        self.stats = stats
        self.today = today
        self.calendar = calendar
        idle = Dictionary(uniqueKeysWithValues: items.map {
            ($0.id, Freshness.idleDays(for: $0, stats: stats[$0.id], today: today, calendar: calendar))
        })
        slots = Layering.slots(for: items.filter(\.isAvailable))
    }

    /// The slot this piece takes in a look.
    public func slot(of item: Item) -> OutfitSlot {
        slots[item.id] ?? item.category.slot
    }

    public func idleDays(_ item: Item) -> Int {
        idle[item.id] ?? 0
    }

    public func item(_ id: UUID?) -> Item? {
        guard let id else { return nil }
        return items.first { $0.id == id }
    }

    /// Available pieces for a slot, longest-waiting first, in-season first.
    public func candidates(for slot: OutfitSlot) -> [Item] {
        let season = Season.current(for: today)
        return items
            .filter { $0.isAvailable && self.slot(of: $0) == slot }
            .sorted { a, b in
                let aSeason = a.seasons.isEmpty || a.seasons.contains(season)
                let bSeason = b.seasons.isEmpty || b.seasons.contains(season)
                if aSeason != bSeason { return aSeason }
                let (aIdle, bIdle) = (idleDays(a), idleDays(b))
                if aIdle != bIdle { return aIdle > bIdle }
                return a.name.localizedStandardCompare(b.name) == .orderedAscending
            }
    }

    /// Alternatives for one slot, with the rest of the look locked.
    public func swapOptions(for slot: OutfitSlot, in look: Look) -> [Item] {
        var options = candidates(for: slot)
        if slot == .top { options += candidates(for: .layer) }
        if slot == .layer, let top = item(look[.top]), Layering.kind(top) == .base {
            options += candidates(for: .top).filter { Layering.kind($0) == .shirt }
        }
        return options.filter { option in
            let next = look.setting(option.id, for: slot)
            return !look.itemIDs.contains(option.id) && Layering.compatible(top: item(next[.top]), layer: item(next[.layer]))
        }
    }

    /// Which slots this closet can fill at all.
    public var availableSlots: Set<OutfitSlot> {
        Set(items.filter(\.isAvailable).map(slot(of:)))
    }

    /// Builds a look from what's clean and in season, weighted toward idle pieces.
    ///
    /// - Parameters:
    ///   - rediscover: Guarantees at least one piece idle for 30+ days when one exists.
    ///   - includeOuterwear: nil decides by season (fall and winter add outerwear,
    ///     and winter a layer over the top too).
    public func suggest(
        rediscover: Bool = false,
        // Three states on purpose: on, off, or decide by season.
        // swiftlint:disable:next discouraged_optional_boolean
        includeOuterwear: Bool? = nil,
        using generator: inout some RandomNumberGenerator
    ) -> Look {
        var look = Look()
        let season = Season.current(for: today)
        let wantsLayer = includeOuterwear ?? (season == .fall || season == .winter)

        // Base: top + bottom when possible, otherwise a full-body piece.
        var slots: [OutfitSlot] = []
        let canSeparates = !candidates(for: .top).isEmpty && !candidates(for: .bottom).isEmpty
        if canSeparates {
            slots += [.top, .bottom]
        } else if !candidates(for: .fullBody).isEmpty {
            slots.append(.fullBody)
        } else {
            slots += [OutfitSlot.top, OutfitSlot.bottom].filter { !candidates(for: $0).isEmpty }
        }
        if !candidates(for: .shoes).isEmpty { slots.append(.shoes) }
        if wantsLayer, !candidates(for: .outerwear).isEmpty { slots.append(.outerwear) }
        if season == .winter, slots.contains(.top), !candidates(for: .layer).isEmpty { slots.append(.layer) }

        // Rediscover: anchor the look on a stale piece first.
        if rediscover {
            let stale = slots
                .flatMap { candidates(for: $0) }
                .filter { idleDays($0) >= Freshness.staleAfterDays }
            if let anchor = weightedPick(stale, using: &generator) {
                look.set(anchor.id, for: slot(of: anchor))
            }
        }

        for slot in slots where look[slot] == nil {
            if let pick = weightedPick(candidates(for: slot), using: &generator) {
                look.set(pick.id, for: slot)
            }
        }
        return look
    }

    /// One weighted pick for a single slot: Today's accessory toggle and
    /// "something else" in the swap sheet.
    public func suggestPiece(
        for slot: OutfitSlot,
        excluding excluded: Set<UUID> = [],
        using generator: inout some RandomNumberGenerator
    ) -> Item? {
        weightedPick(candidates(for: slot).filter { !excluded.contains($0.id) }, using: &generator)
    }

    /// Random pick where weight grows with idle days, so fresh-to-you pieces
    /// surface more often but nothing is ever excluded.
    func weightedPick(_ options: [Item], using generator: inout some RandomNumberGenerator) -> Item? {
        guard !options.isEmpty else { return nil }
        let weights = options.map { pow(Double(idleDays($0)) + 3, 1.15) }
        let total = weights.reduce(0, +)
        var target = Double.random(in: 0..<total, using: &generator)
        for (option, weight) in zip(options, weights) {
            target -= weight
            if target < 0 { return option }
        }
        return options.last
    }

    // MARK: Narrative

    /// Facts the Today screen turns into its italic one-liner.
    public struct Narrative: Equatable, Sendable {
        /// The piece that has waited longest, if it's notably stale.
        public let longestWaiting: Item?
        public let longestWaitingDays: Int
        public let staleCount: Int
        public let pieceCount: Int
    }

    public func narrative(for look: Look) -> Narrative {
        let pieces = look.itemIDs.compactMap(item)
        let oldest = pieces.max { idleDays($0) < idleDays($1) }
        let oldestDays = oldest.map(idleDays) ?? 0
        return Narrative(
            longestWaiting: oldestDays >= Freshness.staleAfterDays ? oldest : nil,
            longestWaitingDays: oldestDays,
            staleCount: pieces.count(where: { idleDays($0) >= Freshness.staleAfterDays }),
            pieceCount: pieces.count
        )
    }

    /// Flat-lay input for a look, in slot order.
    public func flatLayPieces(for look: Look, aspectRatios: [UUID: Double]) -> [FlatLayPiece] {
        look.filledSlots.compactMap { slot in
            guard let item = item(look[slot]) else { return nil }
            return FlatLayPiece(
                id: item.id,
                slot: slot,
                aspectRatio: aspectRatios[item.id] ?? 1,
                drawsAsPair: item.singleShoe,
                subcategory: item.subcategory
            )
        }
    }
}
