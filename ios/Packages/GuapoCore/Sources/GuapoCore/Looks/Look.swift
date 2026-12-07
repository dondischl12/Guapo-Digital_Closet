import Foundation

/// An outfit as one item per slot. A full-body piece (dress, jumpsuit, suit)
/// replaces top + bottom, and the type enforces that.
public struct Look: Hashable, Sendable {
    public private(set) var pieces: [OutfitSlot: UUID]

    public init(_ pieces: [OutfitSlot: UUID] = [:]) {
        self.pieces = [:]
        for slot in OutfitSlot.allCases {
            if let id = pieces[slot] { set(id, for: slot) }
        }
    }

    public subscript(slot: OutfitSlot) -> UUID? {
        pieces[slot]
    }

    public var isEmpty: Bool { pieces.isEmpty }

    /// Item ids in slot order (outerwear, top, bottom, full body, shoes, accessory).
    public var itemIDs: [UUID] {
        OutfitSlot.allCases.compactMap { pieces[$0] }
    }

    public var filledSlots: [OutfitSlot] {
        OutfitSlot.allCases.filter { pieces[$0] != nil }
    }

    /// Puts `id` in `slot` (nil clears it), keeping full-body and top/bottom exclusive.
    public mutating func set(_ id: UUID?, for slot: OutfitSlot) {
        guard let id else {
            pieces[slot] = nil
            return
        }
        switch slot {
        case .fullBody:
            pieces[.top] = nil
            pieces[.bottom] = nil
        case .top, .bottom:
            pieces[.fullBody] = nil
        default:
            break
        }
        // An item can only be in one slot.
        for (other, existing) in pieces where existing == id && other != slot {
            pieces[other] = nil
        }
        pieces[slot] = id
    }

    public func setting(_ id: UUID?, for slot: OutfitSlot) -> Look {
        var copy = self
        copy.set(id, for: slot)
        return copy
    }

    /// Drops pieces that are no longer in the closet or not available.
    public func pruned(keeping available: Set<UUID>) -> Look {
        Look(pieces.filter { available.contains($0.value) })
    }
}

/// Stored as `{ "top": "<uuid>", … }`, keyed by slot id, so a saved look reads
/// the same in UserDefaults and in logs.
extension Look: Codable {
    public init(from decoder: any Decoder) throws {
        let raw = try decoder.singleValueContainer().decode([String: UUID].self)
        var pieces: [OutfitSlot: UUID] = [:]
        for (key, id) in raw {
            if let slot = OutfitSlot(rawValue: key) { pieces[slot] = id }
        }
        self.init(pieces)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(Dictionary(uniqueKeysWithValues: pieces.map { ($0.key.rawValue, $0.value) }))
    }
}
