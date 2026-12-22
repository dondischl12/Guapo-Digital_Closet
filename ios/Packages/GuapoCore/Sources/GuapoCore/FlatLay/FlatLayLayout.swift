import Foundation

/// Where a garment sits in an outfit, and on the flat lay. Listed outermost first.
public enum OutfitSlot: String, CaseIterable, Codable, Sendable, Identifiable {
    case outerwear
    /// A top worn over the base top: a sweater, quarter-zip, cardigan, hoodie
    /// or overshirt (see `Layering`).
    case layer
    case top
    case bottom
    case fullBody = "full_body"
    case shoes
    case accessory

    public var id: String { rawValue }

    public var category: GarmentCategory {
        switch self {
        case .outerwear: .outerwear
        case .layer, .top: .top
        case .bottom: .bottom
        case .fullBody: .fullBody
        case .shoes: .shoes
        case .accessory: .accessory
        }
    }

    /// Lowercase noun for copy like "Swap the shoes".
    public var noun: String {
        switch self {
        case .outerwear: "outerwear"
        case .layer: "layer"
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
    /// Real-life size in centimetres, from `GarmentScale`.
    public let realSize: Double
    /// A bag sits at the side of the board; smaller accessories elsewhere.
    public let isBag: Bool

    public init(
        id: UUID,
        slot: OutfitSlot,
        aspectRatio: Double,
        drawsAsPair: Bool = false,
        subcategory: String? = nil
    ) {
        self.id = id
        self.slot = slot
        self.aspectRatio = aspectRatio.isFinite && aspectRatio > 0 ? aspectRatio : 1
        self.drawsAsPair = drawsAsPair && slot == .shoes
        realSize = GarmentScale.size(of: slot.category, subcategory: subcategory)
        isBag = slot == .accessory && GarmentScale.isBag(subcategory)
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
    public let zIndex: Double
}

/// The flat-lay composer's geometry: an outfit board, the way a Pinterest
/// outfit collage shows one.
///
/// Every piece stands upright and in proportion to the others (from
/// `GarmentScale`; shoes and accessories a little larger than life so they
/// read). Outerwear stands at the left; the top cascades in front of it, and
/// a layer in front of the top, each a little lower and to the right, so the
/// layering reads at a glance. Bottoms hang centered under them with the
/// waistband tucked under the hem, shoes stand over the bottoms' lower right,
/// a bag sits at their right, and smaller accessories at the left (under the
/// outerwear when there is some). The whole board is then scaled to fill the
/// stage and centered.
public enum FlatLayLayout {
    /// Stage width ÷ height, from the mockup.
    public static let stageAspectRatio = 0.9

    /// Space between pieces that don't touch, in centimetres.
    static let gap = 4.0
    /// How much of the piece behind each cascading piece covers, as a share of its width.
    static let overlap = 0.12
    /// How much lower each cascading piece starts, as a share of the height of the one behind.
    static let cascadeStep = 0.12
    /// How far the bottoms' waistband tucks under the tops, as a share of the tallest top.
    static let hemTuck = 0.045
    /// Shoes and accessories are drawn larger than life so they read at a glance.
    static let shoeBoost = 1.3
    static let accessoryBoost = 1.5
    static let bagBoost = 1.2
    /// Empty border, in stage heights: wider around a single piece.
    static let margin = 0.075
    static let soloMargin = 0.13

    /// A rectangle on the board, in centimetres, y growing downward.
    struct Box: Equatable {
        var x: Double
        var y: Double
        var width: Double
        var height: Double

        var maxX: Double { x + width }
        var maxY: Double { y + height }
        var midX: Double { x + width / 2 }

        static let zero = Box(x: 0, y: 0, width: 0, height: 0)

        static func union(_ boxes: [Box]) -> Box? {
            boxes.dropFirst().reduce(boxes.first) { $0?.union($1) }
        }

        func union(_ other: Box) -> Box {
            let minX = min(x, other.x)
            let minY = min(y, other.y)
            return Box(x: minX, y: minY, width: max(maxX, other.maxX) - minX, height: max(maxY, other.maxY) - minY)
        }
    }

    /// One image to draw: a piece, or one shoe of a pair.
    struct Drawn {
        let id: String
        let piece: FlatLayPiece
        var box: Box
        let z: Double
    }

    public static func placements(
        for pieces: [FlatLayPiece],
        stageAspectRatio: Double = stageAspectRatio
    ) -> [FlatLayPlacement] {
        guard !pieces.isEmpty else { return [] }
        let drawn = arrange(pieces)
        let solo = pieces.count == 1 && !pieces[0].drawsAsPair
        return fit(drawn, stageAspectRatio: stageAspectRatio, margin: solo ? soloMargin : margin)
            .sorted { $0.zIndex < $1.zIndex }
    }

    // MARK: Arrangement

    static func arrange(_ pieces: [FlatLayPiece]) -> [Drawn] {
        // Slot order, keeping the given order inside a slot.
        let ordered = pieces.enumerated()
            .sorted { (order($0.element.slot), $0.offset) < (order($1.element.slot), $1.offset) }
            .map(\.element)
        func inSlots(_ slots: OutfitSlot...) -> [FlatLayPiece] {
            ordered.filter { slots.contains($0.slot) }
        }

        var board = Board()
        let outer = board.standOuterwear(inSlots(.outerwear))
        // The top (or a full-body piece) first, then its layer in front of it.
        let torso = board.cascadeTorso(inSlots(.top, .fullBody) + inSlots(.layer), inFrontOf: outer)
        let lower = board.hangBottoms(inSlots(.bottom), under: torso, beside: outer)
        // What shoes and accessories gather around: the bottoms, else a
        // full-body piece or the top, else the outerwear.
        let anchor = Box.union(lower) ?? Box.union(torso) ?? Box.union(outer)
        let shoesTop = board.standShoes(inSlots(.shoes), on: anchor)
        let accessories = inSlots(.accessory)
        board.hangBags(accessories.filter(\.isBag), beside: anchor, above: shoesTop)
        board.lineUpSmallAccessories(accessories.filter { !$0.isBag }, under: Box.union(outer), beside: anchor)
        return board.drawn
    }

    /// The board being laid out, one group of pieces at a time.
    struct Board {
        private(set) var drawn: [Drawn] = []

        private mutating func draw(_ piece: FlatLayPiece, _ box: Box, z: Double) {
            drawn.append(Drawn(id: piece.id.uuidString, piece: piece, box: box, z: z))
        }

        /// Outerwear stands at the left, several overlapping left to right.
        mutating func standOuterwear(_ pieces: [FlatLayPiece]) -> [Box] {
            var boxes: [Box] = []
            for (index, piece) in pieces.enumerated() {
                let size = realSize(of: piece)
                let x = boxes.last.map { $0.x + $0.width * (1 - overlap) } ?? 0
                let box = Box(x: x, y: 0, width: size.width, height: size.height)
                draw(piece, box, z: 10 + Double(index) / 10)
                boxes.append(box)
            }
            return boxes
        }

        /// Each torso piece cascades in front of the one behind it, a little
        /// lower and to the right; the first stands in front of the outerwear.
        mutating func cascadeTorso(_ pieces: [FlatLayPiece], inFrontOf outer: [Box]) -> [Box] {
            var boxes: [Box] = []
            for (index, piece) in pieces.enumerated() {
                let size = realSize(of: piece)
                let x = (boxes.last ?? outer.last).map { $0.x + $0.width * (1 - overlap) } ?? 0
                let y = boxes.last.map { $0.y + $0.height * cascadeStep } ?? (outer.first?.height ?? 0) * 0.09
                let box = Box(x: x, y: y, width: size.width, height: size.height)
                draw(piece, box, z: 20 + Double(index))
                boxes.append(box)
            }
            return boxes
        }

        /// Bottoms hang centered under the torso, the waistband tucked under
        /// the hem; with no torso, from the outerwear's right.
        mutating func hangBottoms(_ pieces: [FlatLayPiece], under torso: [Box], beside outer: [Box]) -> [Box] {
            guard !pieces.isEmpty else { return [] }
            let sizes = pieces.map(realSize)
            let total = sizes.map(\.width).reduce(0, +) + gap * Double(sizes.count - 1)
            var left = 0.0
            var top = 0.0
            if let tops = Box.union(torso) {
                left = tops.midX - total / 2
                top = tops.maxY - hemTuck * (torso.map(\.height).max() ?? 0)
            } else if let coat = Box.union(outer) {
                left = coat.maxX - coat.width * overlap
                top = coat.y + coat.height * 0.35
            }
            var boxes: [Box] = []
            for (piece, size) in zip(pieces, sizes) {
                let box = Box(x: left, y: top, width: size.width, height: size.height)
                draw(piece, box, z: 15)
                boxes.append(box)
                left += size.width + gap
            }
            return boxes
        }

        /// Shoes stand over the anchor's lower right, on its bottom edge; more
        /// than one pair go side by side. Returns their top edge (infinity with none).
        mutating func standShoes(_ pieces: [FlatLayPiece], on anchor: Box?) -> Double {
            var shoesTop = Double.infinity
            var nextLeft: Double?
            for piece in pieces {
                let shoes = shoeDraws(for: piece)
                let group = shoes.dropFirst().reduce(shoes[0].box) { $0.union($1.box) }
                let left = nextLeft ?? (anchor.map { $0.maxX - group.width * 0.08 } ?? 0)
                let shiftX = left - group.x
                let shiftY = (anchor?.maxY ?? group.height) - group.maxY
                for shoe in shoes {
                    var moved = shoe
                    moved.box.x += shiftX
                    moved.box.y += shiftY
                    drawn.append(moved)
                    shoesTop = min(shoesTop, moved.box.y)
                }
                nextLeft = left + group.width + gap
            }
            return shoesTop
        }

        /// A bag sits at the anchor's right, from its upper third, clear of the shoes.
        mutating func hangBags(_ pieces: [FlatLayPiece], beside anchor: Box?, above shoesTop: Double) {
            let anchor = anchor ?? .zero
            var bottom = shoesTop - gap
            for (index, piece) in pieces.enumerated() {
                let size = realSize(of: piece)
                let top = min(anchor.y + anchor.height * 0.3, bottom - size.height)
                let box = Box(x: anchor.maxX - size.width * 0.2, y: top, width: size.width, height: size.height)
                draw(piece, box, z: 45 + Double(index) / 10)
                bottom = box.y - gap
            }
        }

        /// Smaller accessories line up at the left: under the outerwear, or
        /// overlapping the anchor's left edge from its upper part down.
        mutating func lineUpSmallAccessories(_ pieces: [FlatLayPiece], under coat: Box?, beside anchor: Box?) {
            let anchor = anchor ?? .zero
            var next: Double?
            for (index, piece) in pieces.enumerated() {
                let size = realSize(of: piece)
                let x = coat.map { $0.midX - size.width / 2 } ?? anchor.x - size.width * 0.85
                let y = next ?? coat.map { $0.maxY + gap } ?? anchor.y + anchor.height * 0.15
                let box = Box(x: x, y: y, width: size.width, height: size.height)
                draw(piece, box, z: 50 + Double(index))
                next = box.maxY + gap
            }
        }
    }

    /// One shoe, or a single-shoe photo drawn as a pair: a long, low shoe
    /// (side view) pairs one in front of and below the other, a tall one
    /// (top view, toe up) pairs side by side.
    static func shoeDraws(for piece: FlatLayPiece) -> [Drawn] {
        let size = realSize(of: piece)
        guard piece.drawsAsPair else {
            let box = Box(x: 0, y: 0, width: size.width, height: size.height)
            return [Drawn(id: piece.id.uuidString, piece: piece, box: box, z: 30)]
        }
        let wide = piece.aspectRatio >= 1
        let behind = Box(x: wide ? size.width * 0.18 : 0, y: 0, width: size.width, height: size.height)
        let inFront = Box(
            x: wide ? 0 : size.width * 0.62,
            y: size.height * (wide ? 0.42 : 0.08),
            width: size.width,
            height: size.height
        )
        return [
            Drawn(id: piece.id.uuidString + "#0", piece: piece, box: behind, z: 30),
            Drawn(id: piece.id.uuidString + "#1", piece: piece, box: inFront, z: 30.1),
        ]
    }

    /// A piece's drawn size in centimetres, keeping its cutout's shape.
    static func realSize(of piece: FlatLayPiece) -> (width: Double, height: Double) {
        let boost = switch piece.slot {
        case .shoes: shoeBoost
        case .accessory: piece.isBag ? bagBoost : accessoryBoost
        default: 1.0
        }
        let extent = piece.realSize * boost
        switch GarmentScale.axis(of: piece.slot.category) {
        case .height:
            return (extent * piece.aspectRatio, extent)
        case .longestSide:
            return piece.aspectRatio >= 1
                ? (extent, extent / piece.aspectRatio)
                : (extent * piece.aspectRatio, extent)
        }
    }

    static func order(_ slot: OutfitSlot) -> Int {
        OutfitSlot.allCases.firstIndex(of: slot) ?? 0
    }

    // MARK: Fitting

    /// Scales the board to fill the stage inside the margin, centered. Works in
    /// "stage units" (height = 1, width = stageAspectRatio), then converts to
    /// fractions per axis.
    static func fit(_ drawn: [Drawn], stageAspectRatio: Double, margin: Double) -> [FlatLayPlacement] {
        guard let first = drawn.first else { return [] }
        let board = drawn.dropFirst().reduce(first.box) { $0.union($1.box) }
        let scale = min(
            (stageAspectRatio - 2 * margin) / max(board.width, 1e-9),
            (1 - 2 * margin) / max(board.height, 1e-9)
        )
        let offsetX = (stageAspectRatio - board.width * scale) / 2 - board.x * scale
        let offsetY = (1 - board.height * scale) / 2 - board.y * scale
        return drawn.map { item in
            let box = item.box
            return FlatLayPlacement(
                id: item.id,
                pieceID: item.piece.id,
                slot: item.piece.slot,
                center: UnitPair(
                    (offsetX + box.midX * scale) / stageAspectRatio,
                    offsetY + (box.y + box.height / 2) * scale
                ),
                size: UnitPair(box.width * scale / stageAspectRatio, box.height * scale),
                zIndex: item.z
            )
        }
    }
}
