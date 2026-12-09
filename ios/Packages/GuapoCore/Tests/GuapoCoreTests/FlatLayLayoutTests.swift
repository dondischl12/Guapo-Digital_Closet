import Foundation
import Testing
@testable import GuapoCore

@Suite("Flat-lay layout")
struct FlatLayLayoutTests {
    let coat = FlatLayPiece(id: UUID(), slot: .outerwear, aspectRatio: 0.78, subcategory: "parka")
    let sweater = FlatLayPiece(id: UUID(), slot: .layer, aspectRatio: 0.9, subcategory: "quarter-zip")
    let top = FlatLayPiece(id: UUID(), slot: .top, aspectRatio: 0.95, subcategory: "oxford shirt")
    let bottom = FlatLayPiece(id: UUID(), slot: .bottom, aspectRatio: 0.52, subcategory: "jeans")
    let shoes = FlatLayPiece(id: UUID(), slot: .shoes, aspectRatio: 1.7, subcategory: "loafers")

    func bySlot(_ placements: [FlatLayPlacement]) -> [OutfitSlot: FlatLayPlacement] {
        Dictionary(placements.map { ($0.slot, $0) }, uniquingKeysWith: { first, _ in first })
    }

    /// A placement's size in stage units (height = 1, width = the stage's aspect ratio).
    func stageSize(_ placement: FlatLayPlacement) -> (width: Double, height: Double) {
        (placement.size.x * FlatLayLayout.stageAspectRatio, placement.size.y)
    }

    func bottomEdge(_ placement: FlatLayPlacement) -> Double { placement.center.y + placement.size.y / 2 }
    func topEdge(_ placement: FlatLayPlacement) -> Double { placement.center.y - placement.size.y / 2 }
    func leftEdge(_ placement: FlatLayPlacement) -> Double { placement.center.x - placement.size.x / 2 }
    func rightEdge(_ placement: FlatLayPlacement) -> Double { placement.center.x + placement.size.x / 2 }

    @Test func layersCascadeFromTheCoatAndTheBottomsTuckUnderThem() throws {
        let placements = FlatLayLayout.placements(for: [shoes, bottom, top, sweater, coat])
        let slots = bySlot(placements)
        let outer = try #require(slots[.outerwear])
        let layer = try #require(slots[.layer])
        let base = try #require(slots[.top])
        let pants = try #require(slots[.bottom])
        let loafers = try #require(slots[.shoes])

        #expect(outer.center.x < base.center.x && base.center.x < layer.center.x, "coat, top, layer, left to right")
        #expect(leftEdge(base) < rightEdge(outer) && leftEdge(layer) < rightEdge(base), "each overlaps the one behind")
        #expect(outer.zIndex < base.zIndex && base.zIndex < layer.zIndex, "each in front of the one behind")
        #expect(topEdge(outer) < topEdge(base) && topEdge(base) < topEdge(layer), "each a little lower")
        #expect(topEdge(pants) < max(bottomEdge(base), bottomEdge(layer)), "the waistband tucks under the hem")
        #expect(pants.zIndex < base.zIndex, "the tops hang over the waistband")
        #expect(abs(pants.center.x - (leftEdge(base) + rightEdge(layer)) / 2) < 1e-9, "bottoms centered under the tops")
        #expect(leftEdge(loafers) < rightEdge(pants) && rightEdge(loafers) > rightEdge(pants), "shoes over the lower right")
        #expect(abs(bottomEdge(loafers) - bottomEdge(pants)) < 1e-9, "shoes stand where the bottoms end")
        #expect(placements.map(\.zIndex) == placements.map(\.zIndex).sorted(), "painted back to front")
    }

    @Test func aBagSitsAtTheRightAndSmallThingsAtTheLeft() throws {
        let bag = FlatLayPiece(id: UUID(), slot: .accessory, aspectRatio: 1.1, subcategory: "shoulder bag")
        let glasses = FlatLayPiece(id: UUID(), slot: .accessory, aspectRatio: 2.4, subcategory: "sunglasses")
        let placements = FlatLayLayout.placements(for: [top, bottom, shoes, bag, glasses])
        let pants = try #require(bySlot(placements)[.bottom])
        let loafers = try #require(bySlot(placements)[.shoes])
        let bagPlacement = try #require(placements.first { $0.pieceID == bag.id })
        let glassesPlacement = try #require(placements.first { $0.pieceID == glasses.id })
        #expect(bagPlacement.center.x > pants.center.x && rightEdge(bagPlacement) > rightEdge(pants))
        #expect(bottomEdge(bagPlacement) < topEdge(loafers), "the bag stays clear of the shoes")
        #expect(glassesPlacement.center.x < pants.center.x && leftEdge(glassesPlacement) < leftEdge(pants))
        #expect(!top.isBag && bag.isBag && !glasses.isBag)
    }

    @Test func accessoriesGoUnderTheCoatWhenThereIsOne() throws {
        let beanie = FlatLayPiece(id: UUID(), slot: .accessory, aspectRatio: 1, subcategory: "beanie")
        let placements = FlatLayLayout.placements(for: [coat, top, bottom, beanie])
        let outer = try #require(bySlot(placements)[.outerwear])
        let hat = try #require(bySlot(placements)[.accessory])
        #expect(topEdge(hat) > bottomEdge(outer))
        #expect(abs(hat.center.x - outer.center.x) < 1e-9)
    }

    @Test func piecesStandUprightInRealProportion() throws {
        let slots = bySlot(FlatLayLayout.placements(for: [coat, sweater, top, bottom, shoes]))
        let jeans = try stageSize(#require(slots[.bottom]))
        let parka = try stageSize(#require(slots[.outerwear]))
        let quarterZip = try stageSize(#require(slots[.layer]))
        let loafers = try stageSize(#require(slots[.shoes]))
        // jeans 104 cm, parka 88, quarter-zip 68; loafers 30 cm drawn 1.3× larger
        #expect(abs(jeans.height / parka.height - 104.0 / 88) < 1e-9)
        #expect(abs(parka.height / quarterZip.height - 88.0 / 68) < 1e-9)
        #expect(abs(loafers.width / jeans.height - 30 * 1.3 / 104) < 1e-9)
        #expect(abs(parka.width / parka.height - 0.78) < 1e-9, "keeps the cutout's shape")
    }

    @Test func singleShoeIsDrawnAsAnOffsetPair() {
        let single = FlatLayPiece(id: UUID(), slot: .shoes, aspectRatio: 1.9, drawsAsPair: true)
        let placements = FlatLayLayout.placements(for: [top, bottom, single])
        let shoeDraws = placements.filter { $0.slot == .shoes }
        #expect(shoeDraws.count == 2)
        #expect(Set(shoeDraws.map(\.id)).count == 2, "each drawn copy has its own id")
        #expect(shoeDraws[0].center != shoeDraws[1].center)
        #expect(shoeDraws[0].size == shoeDraws[1].size)
    }

    @Test func pairRenderingIsIgnoredOutsideTheShoeSlot() {
        let notShoes = FlatLayPiece(id: UUID(), slot: .top, aspectRatio: 1, drawsAsPair: true)
        #expect(!notShoes.drawsAsPair)
    }

    @Test func theSameLookAlwaysLaysOutTheSame() {
        let pieces = [coat, top, bottom, shoes]
        #expect(FlatLayLayout.placements(for: pieces) == FlatLayLayout.placements(for: pieces.reversed()))
    }

    @Test func everyPieceStaysOnStageAndTheBoardFillsIt() {
        let accessory = FlatLayPiece(id: UUID(), slot: .accessory, aspectRatio: 1.2, subcategory: "cap")
        let fullBody = FlatLayPiece(id: UUID(), slot: .fullBody, aspectRatio: 0.48, subcategory: "dress")
        let combos: [[FlatLayPiece]] = [
            [coat, sweater, top, bottom, shoes, accessory],
            [top, bottom, shoes, accessory],
            [coat, fullBody, shoes],
            [sweater, fullBody, shoes, accessory],
            [shoes, accessory],
            [top],
        ]
        for combo in combos {
            let placements = FlatLayLayout.placements(for: combo)
            let left = placements.map { $0.center.x - $0.size.x / 2 }.min() ?? 0
            let right = placements.map { $0.center.x + $0.size.x / 2 }.max() ?? 0
            let top = placements.map { $0.center.y - $0.size.y / 2 }.min() ?? 0
            let bottom = placements.map { $0.center.y + $0.size.y / 2 }.max() ?? 0
            #expect(left >= -1e-9 && right <= 1 + 1e-9 && top >= -1e-9 && bottom <= 1 + 1e-9, "\(combo.map(\.slot))")
            #expect(abs((left + right) / 2 - 0.5) < 1e-9 && abs((top + bottom) / 2 - 0.5) < 1e-9, "centered")
            let fillsWidth = abs(right - left - (1 - 2 * FlatLayLayout.margin / FlatLayLayout.stageAspectRatio)) < 1e-6
            let fillsHeight = abs(bottom - top - (1 - 2 * FlatLayLayout.margin)) < 1e-6
            #expect(combo.count == 1 || fillsWidth || fillsHeight, "fills the stage one way")
        }
    }

    @Test func aLonePieceIsCenteredWithRoomAroundIt() throws {
        let placement = try #require(FlatLayLayout.placements(for: [top]).first)
        #expect(abs(placement.center.x - 0.5) < 1e-9 && abs(placement.center.y - 0.5) < 1e-9)
        #expect(placement.size.y <= 1 - 2 * FlatLayLayout.soloMargin + 1e-9)
    }

    @Test func badAspectRatiosFallBackToSquare() {
        #expect(FlatLayPiece(id: UUID(), slot: .top, aspectRatio: .nan).aspectRatio == 1)
        #expect(FlatLayPiece(id: UUID(), slot: .top, aspectRatio: 0).aspectRatio == 1)
    }
}

@Suite("Garment scale")
struct GarmentScaleTests {
    @Test func subcategoriesGiveRealSizesWithTheMostSpecificWordFirst() {
        #expect(GarmentScale.size(of: .top, subcategory: "Sweatshirt") == 68)
        #expect(GarmentScale.size(of: .top, subcategory: "oxford shirt") == 78)
        #expect(GarmentScale.size(of: .top, subcategory: "shirt") == 77)
        #expect(GarmentScale.size(of: .outerwear, subcategory: "trench coat") == 110)
        #expect(GarmentScale.size(of: .bottom, subcategory: "mini skirt") == 42)
        #expect(GarmentScale.size(of: .accessory, subcategory: "beanie") == 24)
    }

    @Test func unknownPiecesGetTheirCategorysUsualSize() {
        #expect(GarmentScale.size(of: .bottom, subcategory: nil) == 102)
        #expect(GarmentScale.size(of: .shoes, subcategory: "mules") == 30)
    }
}

@Suite("Closet tile fit")
struct TileFitTests {
    @Test func widePiecesAndTallPiecesCoverTheSameArea() {
        let shoes = TileFit.size(aspectRatio: 1.6, width: 160, height: 148)
        let coat = TileFit.size(aspectRatio: 0.78, width: 160, height: 148)
        #expect(abs(shoes.width * shoes.height - coat.width * coat.height) < 1e-6)
        #expect(abs(shoes.width / shoes.height - 1.6) < 1e-9)
    }

    @Test func extremeShapesStayInsideTheTile() {
        let belt = TileFit.size(aspectRatio: 6, width: 160, height: 148)
        #expect(belt.width == 160)
        let scarf = TileFit.size(aspectRatio: 0.2, width: 160, height: 148)
        #expect(scarf.height == 148)
        let unknown = TileFit.size(aspectRatio: .nan, width: 100, height: 100)
        #expect(unknown.width == TileFit.size(aspectRatio: 1, width: 100, height: 100).width)
    }
}
