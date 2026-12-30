import Foundation

/// A look with its rubric score.
public struct ScoredLook: Hashable, Sendable {
    public let look: Look
    public let score: Double

    public init(look: Look, score: Double) {
        self.look = look
        self.score = score
    }
}

/// One alternative in the swap sheet: the piece, how the look scores with
/// it, and the one or two reasons it ranks where it does.
public struct SwapOption: Hashable, Sendable, Identifiable {
    public let item: Item
    public let score: Double
    public let highlights: [String]

    public var id: UUID { item.id }
}

/// Why an outfit can't be shown as-is (used to check the stylist model's
/// answers on the phone too, belt and braces).
public enum LookProblem: Hashable, Sendable {
    case unknownPiece
    case wrongSlot(OutfitSlot)
    case noBase
    case noShoes
    case missingPinned
    case nothingRediscovered
}

/// Builds and ranks looks on the phone with the rubric: the offline (and
/// demo) stylist, the swap sheet's ranking, and the layer to add when the
/// weather turns. The stylist model does the creative work when it's
/// reachable; this keeps every feature working when it isn't.
public struct LocalStylist: Sendable {
    public let pool: CandidatePool
    public let rubric: OutfitRubric

    public init(pool: CandidatePool) {
        self.pool = pool
        rubric = OutfitRubric(pool: pool)
    }

    // MARK: Scoring

    public func pieces(of look: Look) -> [OutfitSlot: Item] {
        var result: [OutfitSlot: Item] = [:]
        for slot in look.filledSlots {
            if let item = pool.item(look[slot]) { result[slot] = item }
        }
        return result
    }

    public func score(_ look: Look) -> OutfitRubric.Score {
        rubric.score(pieces(of: look))
    }

    // MARK: Checking

    /// Structure and today's constraints. Unknown pieces and wrong slots come
    /// first; an empty answer means the look is fine to show.
    public func problems(with pieces: [OutfitSlot: UUID]) -> [LookProblem] {
        var problems: [LookProblem] = []
        for (slot, id) in pieces {
            guard let item = pool.item(id) else {
                problems.append(.unknownPiece)
                continue
            }
            if pool.slot(of: item) != slot, !pool.choices(for: slot).contains(where: { $0.id == id }) {
                problems.append(.wrongSlot(slot))
            }
        }
        if !Layering.compatible(top: pool.item(pieces[.top]), layer: pool.item(pieces[.layer])) { problems.append(.noBase) }
        let separates = pieces[.top] != nil && pieces[.bottom] != nil
        let fullBody = pieces[.fullBody] != nil
        if separates == fullBody || (fullBody && (pieces[.top] != nil || pieces[.bottom] != nil)) {
            problems.append(.noBase)
        }
        if pieces[.shoes] == nil, !pool.candidates(for: .shoes).isEmpty { problems.append(.noShoes) }
        if let pinned = pool.context.pinned, !pieces.values.contains(pinned) { problems.append(.missingPinned) }
        if pool.context.rediscover, pool.hasStalePieces,
           !pieces.values.contains(where: { (pool.idleDays[$0] ?? 0) >= Freshness.staleAfterDays })
        {
            problems.append(.nothingRediscovered)
        }
        return problems
    }

    // MARK: Building

    /// Up to `count` distinct looks, best first. `variety` above zero trades a
    /// little score for not always landing on the same answer (shuffle).
    public func looks(
        count: Int,
        variety: Double = 0.03,
        using generator: inout some RandomNumberGenerator
    ) -> [ScoredLook] {
        guard pool.canMakeLook, count > 0 else { return [] }
        var seen = Set<Look>()
        var scored: [ScoredLook] = []
        for _ in 0..<240 {
            let look = sample(using: &generator)
            guard problems(with: look.pieces).isEmpty, seen.insert(look).inserted else { continue }
            scored.append(ScoredLook(look: look, score: score(look).total))
        }
        // One pass of coordinate ascent on the best few: try every piece in every slot.
        let seeds = scored.sorted { $0.score > $1.score }.prefix(12)
        for seed in seeds {
            let improved = climb(seed)
            if seen.insert(improved.look).inserted { scored.append(improved) }
        }
        return pick(count: count, from: scored, variety: variety, using: &generator)
    }

    private func options(_ slot: OutfitSlot, pin: OutfitSlot?, coat: Bool, cool: Bool) -> [UUID?] {
        if slot == pin { return [pool.context.pinned] }
        let ids = pool.choices(for: slot).map { Optional($0.id) }
        switch slot {
        case .shoes: return ids.isEmpty ? [nil] : ids
        case .outerwear: return coat ? [nil] + ids : [nil]
        case .layer: return cool ? [nil] + ids : [nil]
        case .accessory: return pool.context.rediscover ? [nil] + ids : [nil]
        default: return ids
        }
    }

    /// Enumerate small closets exactly. Bound work before constructing the product.
    private func combinations() -> [ScoredLook]? {
        let pin = pool.item(pool.context.pinned).map(pool.slot(of:))
        let forecast = pool.context.weather
        let season = Season.current(for: pool.today)
        let cool = forecast.map { $0.lowC < 17 } ?? (season == .winter || season == .fall)
        let coat = forecast?.needsLayer ?? cool
        var results: [ScoredLook] = []
        for base in [[OutfitSlot.top, .bottom], [.fullBody]] {
            var slots = base + [.shoes, .outerwear, .layer, .accessory]
            if base.contains(.fullBody), pin != .layer { slots.removeAll { $0 == .layer } }
            let choices: [[UUID?]] = slots.map { slot in
                options(slot, pin: pin, coat: coat, cool: cool)
            }
            if choices.contains(where: \.isEmpty) { continue }
            let size = choices.reduce(1) { min(513, $0 * $1.count) }
            guard size + results.count <= 512 else { return nil }
            for index in 0..<size {
                var offset = index
                var look = Look()
                for (slot, ids) in zip(slots, choices) {
                    look.set(ids[offset % ids.count], for: slot)
                    offset /= ids.count
                }
                if problems(with: look.pieces).isEmpty {
                    results.append(ScoredLook(look: look, score: score(look).total))
                }
            }
        }
        return results
    }

    /// The slots a look should fill today.
    private func slots(using generator: inout some RandomNumberGenerator) -> [OutfitSlot] {
        var slots: [OutfitSlot] = []
        let canSeparates = !pool.candidates(for: .top).isEmpty && !pool.candidates(for: .bottom).isEmpty
        let canFullBody = !pool.candidates(for: .fullBody).isEmpty
        let pinnedSlot = pool.item(pool.context.pinned).map(pool.slot(of:))
        let wantsFullBody: Bool = if pinnedSlot == .fullBody {
            true
        } else if pinnedSlot == .top || pinnedSlot == .bottom || !canFullBody {
            false
        } else {
            !canSeparates || Double.random(in: 0..<1, using: &generator) < 0.25
        }
        slots += wantsFullBody ? [.fullBody] : [.top, .bottom]
        if !pool.candidates(for: .shoes).isEmpty { slots.append(.shoes) }
        let season = Season.current(for: pool.today)
        let wantsLayer = pool.context.weather?.needsLayer ?? (season == .fall || season == .winter)
        let optional = pool.context.weather.map { $0.lowC >= 5 && !$0.wet && !$0.windy } ?? true
        let addJacket = wantsLayer && (!optional || Double.random(in: 0..<1, using: &generator) < 0.55)
        if addJacket || pinnedSlot == .outerwear, !pool.candidates(for: .outerwear).isEmpty {
            slots.append(.outerwear)
        }
        // A layer over the top on a cool day, and sometimes on a mild one.
        let lowC = pool.context.weather?.lowC ?? (season == .winter ? 4 : season == .fall ? 12 : 20)
        let layerChance = lowC < 12 ? 0.85 : lowC < 17 ? 0.5 : 0
        let wantsMidLayer = pinnedSlot == .layer || Double.random(in: 0..<1, using: &generator) < layerChance
        if wantsMidLayer, !wantsFullBody || pinnedSlot == .layer, !pool.candidates(for: .layer).isEmpty {
            slots.append(.layer)
        }
        if pinnedSlot == .accessory { slots.append(.accessory) }
        return slots
    }

    private func sample(using generator: inout some RandomNumberGenerator) -> Look {
        var look = Look()
        if let pinned = pool.item(pool.context.pinned) {
            look.set(pinned.id, for: pool.slot(of: pinned))
        }
        let slots = slots(using: &generator)
        if pool.context.rediscover, !look.itemIDs.contains(where: { (pool.idleDays[$0] ?? 0) >= Freshness.staleAfterDays }) {
            let stale = slots.filter { look[$0] == nil }
                .flatMap { pool.candidates(for: $0) }
                .filter { pool.idleDays($0) >= Freshness.staleAfterDays }
            if let anchor = weightedPick(stale, using: &generator) {
                look.set(anchor.id, for: pool.slot(of: anchor))
            }
        }
        for slot in slots where look[slot] == nil {
            look.set(weightedPick(pool.choices(for: slot), using: &generator)?.id, for: slot)
        }
        return look
    }

    private func climb(_ start: ScoredLook) -> ScoredLook {
        var best = start
        for slot in best.look.filledSlots {
            if best.look[slot] == pool.context.pinned { continue }
            for candidate in pool.choices(for: slot) where !best.look.itemIDs.contains(candidate.id) {
                let next = best.look.setting(candidate.id, for: slot)
                guard problems(with: next.pieces).isEmpty else { continue }
                let total = score(next).total
                if total > best.score { best = ScoredLook(look: next, score: total) }
            }
        }
        return best
    }

    /// Best first, each new look differing from the ones before it in at
    /// least two pieces when the closet allows.
    private func pick(
        count: Int,
        from scored: [ScoredLook],
        variety: Double,
        using generator: inout some RandomNumberGenerator
    ) -> [ScoredLook] {
        var remaining = scored.sorted { $0.score > $1.score }.prefix(40).map(\.self)
        var chosen: [ScoredLook] = []
        for minimumDifference in [2, 1] {
            while chosen.count < count {
                let eligible = remaining.filter { candidate in
                    chosen.allSatisfy { Self.difference($0.look, candidate.look) >= minimumDifference }
                }
                guard let next = softmaxPick(eligible, temperature: variety, using: &generator) else { break }
                chosen.append(next)
                remaining.removeAll { $0.look == next.look }
            }
        }
        return chosen.sorted { $0.score > $1.score }
    }

    /// How many pieces one look would have to change to become the other.
    static func difference(_ a: Look, _ b: Look) -> Int {
        let (left, right) = (Set(a.itemIDs), Set(b.itemIDs))
        return max(left.subtracting(right).count, right.subtracting(left).count)
    }

    private func softmaxPick(
        _ options: [ScoredLook],
        temperature: Double,
        using generator: inout some RandomNumberGenerator
    ) -> ScoredLook? {
        guard let top = options.max(by: { $0.score < $1.score }) else { return nil }
        guard temperature > 0 else { return top }
        let weights = options.map { exp(($0.score - top.score) / temperature) }
        var target = Double.random(in: 0..<weights.reduce(0, +), using: &generator)
        for (option, weight) in zip(options, weights) {
            target -= weight
            if target < 0 { return option }
        }
        return options.last
    }

    /// Freshness-weighted random pick, so sampling explores pieces you haven't worn.
    private func weightedPick(_ options: [Item], using generator: inout some RandomNumberGenerator) -> Item? {
        guard !options.isEmpty else { return nil }
        let weights = options.map { pow(Double(pool.idleDays($0)) + 3, 1.15) }
        var target = Double.random(in: 0..<weights.reduce(0, +), using: &generator)
        for (option, weight) in zip(options, weights) {
            target -= weight
            if target < 0 { return option }
        }
        return options.last
    }

    // MARK: Swap

    /// Every allowed alternative for one slot with the rest of the look
    /// locked, best first, each with what it does better than the current piece.
    public func swapOptions(for slot: OutfitSlot, in look: Look) -> [SwapOption] {
        let current = pieces(of: look)
        let currentScore = rubric.score(current)
        return pool.choices(for: slot)
            .filter { candidate in
                let next = look.setting(candidate.id, for: slot)
                return Layering.compatible(top: pool.item(next[.top]), layer: pool.item(next[.layer]))
            }
            .filter { $0.id != look[slot] && !look.itemIDs.contains($0.id) }
            .map { candidate in
                let next = pieces(of: look.setting(candidate.id, for: slot))
                let nextScore = rubric.score(next)
                return SwapOption(
                    item: candidate,
                    score: nextScore.total,
                    highlights: highlights(for: candidate, from: currentScore, to: nextScore, hadPiece: look[slot] != nil)
                )
            }
            .sorted { a, b in
                if a.score != b.score { return a.score > b.score }
                return a.item.name.localizedStandardCompare(b.item.name) == .orderedAscending
            }
    }

    private func highlights(
        for item: Item,
        from before: OutfitRubric.Score,
        to after: OutfitRubric.Score,
        hadPiece: Bool
    ) -> [String] {
        var notes: [String] = []
        let idle = pool.idleDays(item)
        if idle >= Freshness.staleAfterDays { notes.append("Waiting \(idle) days") }
        guard hadPiece else { return notes }
        // Weighted gain per dimension, biggest first. Freshness already has its own note.
        var gains: [(dimension: OutfitRubric.Dimension, gain: Double)] = []
        for dimension in OutfitRubric.Dimension.allCases where dimension != .freshness {
            let delta: Double = after[dimension] - before[dimension]
            if delta > 0.04 { gains.append((dimension, delta * dimension.weight)) }
        }
        gains.sort { $0.gain > $1.gain }
        for entry in gains where notes.count < 2 {
            notes.append(Self.phrase(for: entry.dimension, context: pool.context))
        }
        return notes
    }

    static func phrase(for dimension: OutfitRubric.Dimension, context: StyleContext) -> String {
        switch dimension {
        case .silhouette: "Better proportions"
        case .personalFit: "Kinder to your fit notes"
        case .freshness: "Fresher pick"
        case .color: "Better color balance"
        case .formality: "Closer in formality"
        case .cohesion: "Same mood as the rest"
        case .texture: "Better texture mix"
        case .context: context.wantsComfort && context.weather == nil ? "Easier on your feet" : "Better for the weather"
        }
    }

    // MARK: Weather turns

    /// The layer to add (or the warmer one to swap in) when the forecast
    /// changes, keeping the rest of the look. Nil when the look already suits it.
    public func layer(for look: Look) -> Item? {
        guard let weather = pool.context.weather, weather.needsLayer else { return nil }
        if rubric.weatherFit(pieces(of: look), weather) >= 0.95 { return nil }
        if let current = pool.item(look[.outerwear]), weather.layerWarmth.contains(current.warmth ?? 3) {
            return nil
        }
        return swapOptions(for: .outerwear, in: look).first { option in
            weather.layerWarmth.contains(option.item.warmth ?? 3)
        }?.item
    }
}

extension LocalStylist {
    /// Looks ready to show, named and explained on the phone.
    public func styledLooks(count: Int, using generator: inout some RandomNumberGenerator) -> [StyledLook] {
        var names = Set<String>()
        return looks(count: count, using: &generator).map { scored in
            let pieces = pieces(of: scored.look)
            let name = LookCopy.name(for: OutfitSlot.allCases.compactMap { pieces[$0] }, avoiding: names)
            names.insert(name)
            return StyledLook(
                look: scored.look,
                name: name,
                reason: LookCopy.reason(for: pieces, pool: pool),
                source: .local,
                score: scored.score
            )
        }
    }

    /// Select a whole set, favoring different foundations over cosmetic changes.
    /// The model keeps its own name and explanation only for an exact match.
    public func recommendations(
        from proposals: [StyledLook], avoiding previous: [Look], using generator: inout some RandomNumberGenerator
    ) -> [StyledLook] {
        var candidates = proposals.map { ScoredLook(look: $0.look, score: $0.score + 0.035) }
        var seen = Set(proposals.map(\.look))
        // Do not second-guess free text the local rules cannot interpret.
        if proposals.isEmpty || pool.context.request == nil {
            let local = combinations() ?? looks(count: 12, variety: 0.008, using: &generator)
            for option in local where seen.insert(option.look).inserted { candidates.append(option) }
        }
        let recent = Set(previous)
        var selected: [StyledLook] = []
        var names = Set(proposals.map(\.name))
        let best = candidates.map(\.score).max() ?? 0
        candidates.removeAll { $0.score < best - 0.115 }
        while selected.count < 3, !candidates.isEmpty {
            func utility(_ option: ScoredLook) -> Double {
                let penalty = selected.map { Self.similarity(option.look, $0.look) }.max() ?? 0
                return option.score - penalty - (recent.contains(option.look) ? 0.12 : 0)
            }
            guard let winner = candidates.max(by: { utility($0) < utility($1) }) else { break }
            candidates.removeAll { $0.look == winner.look }
            if let proposal = proposals.first(where: { $0.look == winner.look }) {
                selected.append(proposal)
                names.insert(proposal.name)
            } else {
                let items = pieces(of: winner.look)
                let name = LookCopy.name(for: OutfitSlot.allCases.compactMap { items[$0] }, avoiding: names)
                names.insert(name)
                selected.append(StyledLook(
                    look: winner.look,
                    name: name,
                    reason: LookCopy.reason(for: items, pool: pool),
                    source: .local,
                    score: winner.score
                ))
            }
        }
        return selected
    }

    private static func similarity(_ a: Look, _ b: Look) -> Double {
        let sameTop = (a[.layer] ?? a[.top] ?? a[.fullBody]) == (b[.layer] ?? b[.top] ?? b[.fullBody])
        if sameTop, a[.bottom] == b[.bottom] { return 0.085 }
        if sameTop { return 0.026 }
        return difference(a, b) < 2 ? 0.014 : 0
    }

    /// A look after you changed it by hand: same name, a reason that matches
    /// what's there now, and a fresh score.
    public func restyled(_ styled: StyledLook, as look: Look) -> StyledLook {
        let pieces = pieces(of: look)
        return StyledLook(
            look: look,
            name: styled.name,
            reason: LookCopy.reason(for: pieces, pool: pool),
            source: styled.source,
            score: score(look).total
        )
    }
}
