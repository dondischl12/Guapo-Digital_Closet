import Foundation
import Testing
@testable import GuapoCore

@Suite("Flat-lay layout")
struct FlatLayLayoutTests {
    let coat = FlatLayPiece(id: UUID(), slot: .outerwear, aspectRatio: 0.78)
    let top = FlatLayPiece(id: UUID(), slot: .top, aspectRatio: 1.05)
    let bottom = FlatLayPiece(id: UUID(), slot: .bottom, aspectRatio: 0.52)
    let shoes = FlatLayPiece(id: UUID(), slot: .shoes, aspectRatio: 1.7)

    @Test func signatureLookFollowsTheAtelierSpec() throws {
        let placements = FlatLayLayout.placements(for: [shoes, bottom, top, coat], jitter: false)
        let bySlot = Dictionary(uniqueKeysWithValues: placements.map { ($0.slot, $0) })

        let outerwear = try #require(bySlot[.outerwear])
        let topPlacement = try #require(bySlot[.top])
        let bottomPlacement = try #require(bySlot[.bottom])
        let shoePlacement = try #require(bySlot[.shoes])

        #expect(outerwear.rotationDegrees == -7)
        #expect(topPlacement.rotationDegrees == 6)
        #expect(bottomPlacement.rotationDegrees == -3)
        #expect(outerwear.center.x < 0.5 && outerwear.center.y < 0.5, "outerwear top-left")
        #expect(topPlacement.center.x > 0.5 && topPlacement.center.y < 0.5, "top top-right")
        #expect(bottomPlacement.center.y > 0.5, "bottoms below")
        #expect(shoePlacement.center.x > 0.7 && shoePlacement.center.y > 0.7, "shoes bottom-right")
        #expect(placements.map(\.slot) == [.outerwear, .bottom, .top, .shoes], "painted back to front")
    }

    @Test func singleShoeIsDrawnAsAnOffsetPair() {
        let single = FlatLayPiece(id: UUID(), slot: .shoes, aspectRatio: 1.9, drawsAsPair: true)
        let placements = FlatLayLayout.placements(for: [top, bottom, single], jitter: false)
        let shoeDraws = placements.filter { $0.slot == .shoes }
        #expect(shoeDraws.count == 2)
        #expect(Set(shoeDraws.map(\.id)).count == 2, "each drawn copy has its own id")
        #expect(shoeDraws.map(\.rotationDegrees) == [-12, -4])
    }

    @Test func pairRenderingIsIgnoredOutsideTheShoeSlot() {
        let notShoes = FlatLayPiece(id: UUID(), slot: .top, aspectRatio: 1, drawsAsPair: true)
        #expect(!notShoes.drawsAsPair)
    }

    @Test func sizesPreserveAspectRatioAndFitTheBox() {
        for aspect in [0.3, 0.52, 1.0, 1.7, 3.0] {
            let size = FlatLayLayout.aspectFit(aspectRatio: aspect, box: UnitPair(0.4, 0.5), stageAspectRatio: 0.9)
            let pixelAspect = (size.x * 0.9) / size.y
            #expect(abs(pixelAspect - aspect) < 0.0001)
            #expect(size.x <= 0.4 + 1e-9 && size.y <= 0.5 + 1e-9)
            #expect(abs(size.x - 0.4) < 1e-9 || abs(size.y - 0.5) < 1e-9, "touches one side of the box")
        }
    }

    @Test func jitterIsSmallAndDeterministic() {
        let pieces = [coat, top, bottom, shoes]
        let first = FlatLayLayout.placements(for: pieces)
        let again = FlatLayLayout.placements(for: pieces.reversed())
        let plain = FlatLayLayout.placements(for: pieces, jitter: false)
        #expect(first == again, "same look, same layout, regardless of input order")
        for (jittered, base) in zip(first, plain) {
            #expect(abs(jittered.rotationDegrees - base.rotationDegrees) <= 1.5)
            #expect(abs(jittered.center.x - base.center.x) <= 0.012)
            #expect(abs(jittered.center.y - base.center.y) <= 0.012)
        }
    }

    @Test func everyPieceStaysOnStage() {
        let accessory = FlatLayPiece(id: UUID(), slot: .accessory, aspectRatio: 1.2)
        let fullBody = FlatLayPiece(id: UUID(), slot: .fullBody, aspectRatio: 0.48)
        let combos: [[FlatLayPiece]] = [
            [coat, top, bottom, shoes, accessory],
            [top, bottom, shoes, accessory],
            [coat, fullBody, shoes],
            [fullBody, shoes, accessory],
            [top],
        ]
        for combo in combos {
            for placement in FlatLayLayout.placements(for: combo) {
                #expect(placement.center.x - placement.size.x / 2 > -0.05, "\(placement.slot) left edge")
                #expect(placement.center.x + placement.size.x / 2 < 1.05, "\(placement.slot) right edge")
                #expect(placement.center.y - placement.size.y / 2 > -0.05, "\(placement.slot) top edge")
                #expect(placement.center.y + placement.size.y / 2 < 1.05, "\(placement.slot) bottom edge")
            }
        }
    }

    @Test func aLonePieceIsCentered() throws {
        let placement = try #require(FlatLayLayout.placements(for: [top], jitter: false).first)
        #expect(placement.center == UnitPair(0.5, 0.5))
    }

    @Test func badAspectRatiosFallBackToSquare() {
        #expect(FlatLayPiece(id: UUID(), slot: .top, aspectRatio: .nan).aspectRatio == 1)
        #expect(FlatLayPiece(id: UUID(), slot: .top, aspectRatio: 0).aspectRatio == 1)
    }
}
