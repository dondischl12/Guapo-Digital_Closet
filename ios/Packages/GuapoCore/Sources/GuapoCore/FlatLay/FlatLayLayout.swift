import Foundation

/// Where a garment sits in an outfit, and on the flat lay.
public enum OutfitSlot: String, CaseIterable, Codable, Sendable, Identifiable {
    case outerwear
    case top
    case bottom
    case fullBody = "full_body"
    case shoes
    case accessory

    public var id: String { rawValue }

    public var category: GarmentCategory {
        switch self {
        case .outerwear: .outerwear
        case .top: .top
        case .bottom: .bottom
        case .fullBody: .fullBody
        case .shoes: .shoes
        case .accessory: .accessory
        }
    }

    /// Lowercase noun for copy like "Swap the shoes".
    public var noun: String {
        switch self {
        case .outerwear: "layer"
        case .top: "top"
        case .bottom: "bottoms"
        case .fullBody: "look"
        case .shoes: "shoes"
        case .accessory: "accessory"
        }
    }
}

/// A point or size as fractions of the stage (0…1 on each axis).
public struct UnitPair: Hashable, Sendable {
    public var x: Double
    public var y: Double

    public init(_ x: Double, _ y: Double) {
        self.x = x
        self.y = y
    }
}

/// One garment to lay out.
public struct FlatLayPiece: Hashable, Sendable, Identifiable {
    public let id: UUID
    public let slot: OutfitSlot
    /// Cutout width ÷ height in pixels. Unknown → 1.
    public let aspectRatio: Double
    /// Draw this cutout twice as an offset pair (single-shoe photos).
    public let drawsAsPair: Bool

    public init(id: UUID, slot: OutfitSlot, aspectRatio: Double, drawsAsPair: Bool = false) {
        self.id = id
        self.slot = slot
        self.aspectRatio = aspectRatio.isFinite && aspectRatio > 0 ? aspectRatio : 1
        self.drawsAsPair = drawsAsPair && slot == .shoes
    }
}

/// Where and how to draw one cutout on the stage.
public struct FlatLayPlacement: Hashable, Sendable, Identifiable {
    /// Unique per drawn image: a shoe pair yields two placements for one piece.
    public let id: String
    public let pieceID: UUID
    public let slot: OutfitSlot
    /// Center, as fractions of stage width and height.
    public let center: UnitPair
    /// Size, as fractions of stage width and height (already aspect-fit).
    public let size: UnitPair
    public let rotationDegrees: Double
    public let zIndex: Double
}

/// The flat-lay composer's geometry.
///
/// Per the Atelier spec: outerwear top-left at about −7°, the top overlapping
/// it top-right at about +6°, bottoms centered below at about −3°, shoes
/// bottom-right (an offset pair at −12° and −4° when the photo is a single
/// shoe). Each look gets small deterministic jitter, seeded by its item ids,
/// so looks don't feel stamped but never shuffle between renders.
public enum FlatLayLayout {
    /// Stage width ÷ height, from the mockup.
    public static let stageAspectRatio = 0.9

    struct Template {
        let center: UnitPair
        /// Max box, as fractions of stage width and height.
        let box: UnitPair
        let rotation: Double
        let z: Double
    }

    public static func placements(
        for pieces: [FlatLayPiece],
        stageAspectRatio: Double = stageAspectRatio,
        jitter: Bool = true
    ) -> [FlatLayPlacement] {
        guard !pieces.isEmpty else { return [] }

        let slots = Set(pieces.map(\.slot))
        var generator = SeededGenerator(seed: StableHash.combined(pieces.map(\.id)))
        var placements: [FlatLayPlacement] = []
        var seenSlots: [OutfitSlot: Int] = [:]

        for piece in pieces.sorted(by: { order($0.slot) < order($1.slot) }) {
            let duplicateIndex = seenSlots[piece.slot, default: 0]
            seenSlots[piece.slot] = duplicateIndex + 1

            if pieces.count == 1 {
                let solo = Template(center: UnitPair(0.5, 0.5), box: UnitPair(0.74, 0.74), rotation: -3, z: 1)
                placements.append(place(piece, solo, suffix: "", stage: stageAspectRatio, jitter: jitter, &generator))
                continue
            }

            if piece.slot == .shoes, piece.drawsAsPair {
                for (index, twin) in pairTemplates.enumerated() {
                    let shifted = offset(twin, duplicateIndex)
                    placements.append(place(
                        piece, shifted, suffix: "#\(index)", stage: stageAspectRatio, jitter: jitter, &generator
                    ))
                }
                continue
            }

            let slotTemplate = offset(template(for: piece.slot, present: slots), duplicateIndex)
            placements.append(place(
                piece, slotTemplate, suffix: "", stage: stageAspectRatio, jitter: jitter, &generator
            ))
        }
        return placements.sorted { $0.zIndex < $1.zIndex }
    }

    // MARK: Templates

    static func template(for slot: OutfitSlot, present: Set<OutfitSlot>) -> Template {
        let hasOuterwear = present.contains(.outerwear)
        let hasFullBody = present.contains(.fullBody)

        switch slot {
        case .outerwear:
            return Template(center: UnitPair(0.31, 0.34), box: UnitPair(0.52, 0.56), rotation: -7, z: 0)
        case .top:
            return hasOuterwear
                ? Template(center: UnitPair(0.69, 0.28), box: UnitPair(0.46, 0.42), rotation: 6, z: 2)
                : Template(center: UnitPair(0.45, 0.28), box: UnitPair(0.56, 0.44), rotation: -4, z: 2)
        case .bottom:
            return hasOuterwear
                ? Template(center: UnitPair(0.47, 0.71), box: UnitPair(0.30, 0.50), rotation: -3, z: 1)
                : Template(center: UnitPair(0.46, 0.71), box: UnitPair(0.32, 0.50), rotation: 2, z: 1)
        case .fullBody:
            return hasOuterwear
                ? Template(center: UnitPair(0.60, 0.50), box: UnitPair(0.46, 0.80), rotation: 4, z: 1)
                : Template(center: UnitPair(0.46, 0.48), box: UnitPair(0.52, 0.82), rotation: -3, z: 1)
        case .shoes:
            return Template(center: UnitPair(0.80, 0.83), box: UnitPair(0.32, 0.20), rotation: -8, z: 3)
        case .accessory:
            return hasOuterwear || hasFullBody
                ? Template(center: UnitPair(0.17, 0.84), box: UnitPair(0.20, 0.15), rotation: 8, z: 4)
                : Template(center: UnitPair(0.84, 0.30), box: UnitPair(0.22, 0.17), rotation: 10, z: 4)
        }
    }

    /// The single-shoe offset pair: −12° behind, −4° in front.
    static let pairTemplates = [
        Template(center: UnitPair(0.77, 0.79), box: UnitPair(0.28, 0.14), rotation: -12, z: 3),
        Template(center: UnitPair(0.82, 0.88), box: UnitPair(0.28, 0.14), rotation: -4, z: 3.1),
    ]

    /// A second piece in an occupied slot is tucked slightly behind the first.
    static func offset(_ template: Template, _ duplicateIndex: Int) -> Template {
        guard duplicateIndex > 0 else { return template }
        let step = Double(duplicateIndex)
        return Template(
            center: UnitPair(template.center.x - 0.06 * step, template.center.y + 0.05 * step),
            box: UnitPair(template.box.x * 0.92, template.box.y * 0.92),
            rotation: template.rotation + 5 * step,
            z: template.z - 0.5 * step
        )
    }

    static func order(_ slot: OutfitSlot) -> Int {
        OutfitSlot.allCases.firstIndex(of: slot) ?? 0
    }

    // MARK: Geometry

    // A private helper: a parameter struct would only rename these.
    // swiftlint:disable:next function_parameter_count
    private static func place(
        _ piece: FlatLayPiece,
        _ template: Template,
        suffix: String,
        stage: Double,
        jitter: Bool,
        _ generator: inout SeededGenerator
    ) -> FlatLayPlacement {
        let size = aspectFit(aspectRatio: piece.aspectRatio, box: template.box, stageAspectRatio: stage)
        var center = template.center
        var rotation = template.rotation
        if jitter {
            center.x += Double.random(in: -0.012...0.012, using: &generator)
            center.y += Double.random(in: -0.012...0.012, using: &generator)
            rotation += Double.random(in: -1.5...1.5, using: &generator)
        }
        return FlatLayPlacement(
            id: piece.id.uuidString + suffix,
            pieceID: piece.id,
            slot: piece.slot,
            center: center,
            size: size,
            rotationDegrees: rotation,
            zIndex: template.z
        )
    }

    /// Largest size with the cutout's aspect ratio that fits the box.
    /// Works in "stage units" (height = 1, width = stageAspectRatio) so the
    /// aspect ratio is honored, then converts back to fractions per axis.
    static func aspectFit(aspectRatio: Double, box: UnitPair, stageAspectRatio: Double) -> UnitPair {
        let boxWidth = box.x * stageAspectRatio
        let boxHeight = box.y
        let width: Double
        let height: Double
        if aspectRatio > boxWidth / boxHeight {
            width = boxWidth
            height = boxWidth / aspectRatio
        } else {
            height = boxHeight
            width = boxHeight * aspectRatio
        }
        return UnitPair(width / stageAspectRatio, height)
    }
}
