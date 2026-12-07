import Foundation

/// Deterministic hashing and randomness.
///
/// Swift's `Hasher` is seeded per process launch, so `hashValue` changes every
/// run. Layout jitter and seeded shuffles must be stable across launches (a
/// look shouldn't rearrange itself on reopen), so they use these instead.
public enum StableHash {
    /// 64-bit FNV-1a over UTF-8 bytes.
    public static func fnv1a(_ string: String) -> UInt64 {
        var hash: UInt64 = 0xCBF2_9CE4_8422_2325
        for byte in string.utf8 {
            hash ^= UInt64(byte)
            hash &*= 0x0000_0100_0000_01B3
        }
        return hash
    }

    /// Order-independent combination of several ids.
    public static func combined(_ ids: some Sequence<UUID>) -> UInt64 {
        ids.map { fnv1a($0.uuidString.lowercased()) }.sorted().reduce(0x9E37_79B9_7F4A_7C15) { partial, next in
            (partial ^ next) &* 0x0000_0100_0000_01B3
        }
    }
}

/// SplitMix64: tiny, fast, good-enough PRNG with an explicit seed.
///
/// Swift note: `RandomNumberGenerator` is a protocol (like a Python ABC). Any
/// type that implements `next()` can be passed to `shuffled(using:)`,
/// `randomElement(using:)`, `Double.random(in:using:)` and friends.
public struct SeededGenerator: RandomNumberGenerator, Sendable {
    private var state: UInt64

    public init(seed: UInt64) {
        state = seed
    }

    public mutating func next() -> UInt64 {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return z ^ (z >> 31)
    }
}
