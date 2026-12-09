import GuapoCore
import SwiftUI

/// The signature component: an outfit's cutouts laid out as an outfit board,
/// upright and in proportion, each with a soft contact shadow.
///
/// Geometry comes from `FlatLayLayout` in GuapoCore (unit-tested); this view
/// only maps unit coordinates onto the stage and handles interaction.
/// Reused by Today, the swap sheet, and later the v1 outfit generator.
struct FlatLayView: View {
    /// A paper label pinned near one piece ("• Coat · not worn in 41 days").
    struct Tag: Equatable {
        let text: String
        let slot: OutfitSlot
    }

    let pieces: [OutfitSlot: Item]
    /// Lifts this piece and dims the rest (the swap sheet's "you're changing this").
    var highlightedSlot: OutfitSlot?
    var tag: Tag?
    /// Makes pieces tappable. Nil renders a static composition.
    var onSelect: ((OutfitSlot) -> Void)?

    @Environment(ImageStore.self) private var images
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The tag's rendered size, so corner placement uses real text metrics.
    @State private var tagSize: CGSize?

    var body: some View {
        let placements = FlatLayLayout.placements(for: flatLayPieces)
        ZStack {
            LinenSurface(cornerRadius: Radius.stage)
            GeometryReader { proxy in
                let stage = proxy.size
                ZStack {
                    ForEach(placements) { placement in
                        if let item = pieces[placement.slot] {
                            piece(item, placement: placement, stage: stage)
                        }
                    }
                    if let tag, placements.contains(where: { $0.slot == tag.slot }) {
                        let size = tagSize ?? Self.estimatedTagSize(for: tag.text)
                        StageTag(text: tag.text)
                            // Part of the artwork: it may grow, but not past the stage.
                            // Larger sizes can press and hold it (Large Content Viewer).
                            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                            .accessibilityShowsLargeContentViewer { Text(tag.text) }
                            .onGeometryChange(for: CGSize.self, of: \.size) { tagSize = $0 }
                            // Narrows what the tag is offered, so long text wraps inside
                            // the stage; the tag itself still hugs its text.
                            .padding(.horizontal, Self.tagInset)
                            .position(Self.tagPosition(size: size, naming: tag.slot, avoiding: placements, stage: stage))
                            .zIndex(100)
                            .transition(.opacity.combined(with: .scale(scale: 0.96)))
                            .accessibilityLabel(tag.text)
                    }
                }
            }
            .padding(Spacing.s)
        }
        .aspectRatio(FlatLayLayout.stageAspectRatio, contentMode: .fit)
        .animation(reduceMotion ? nil : .spring(duration: 0.45, bounce: 0.12), value: pieces)
        .animation(.easeOut(duration: 0.2), value: highlightedSlot)
        .accessibilityElement(children: .contain)
    }

    private var flatLayPieces: [FlatLayPiece] {
        pieces.map { slot, item in
            FlatLayPiece(
                id: item.id,
                slot: slot,
                aspectRatio: images.aspectRatio(for: item),
                drawsAsPair: item.singleShoe,
                subcategory: item.subcategory
            )
        }
    }

    @ViewBuilder
    private func piece(_ item: Item, placement: FlatLayPlacement, stage: CGSize) -> some View {
        let isHighlighted = highlightedSlot == placement.slot
        let isDimmed = highlightedSlot != nil && !isHighlighted
        // A single-shoe photo is drawn twice; only the first copy is announced.
        let isEcho = placement.id.hasSuffix("#1")

        GarmentImage(item: item, stickerOutline: 2.5)
            .frame(width: placement.size.x * stage.width, height: placement.size.y * stage.height)
            .contentShape(Rectangle())
            .garmentShadow()
            .scaleEffect(isHighlighted ? 1.035 : 1)
            .opacity(isDimmed ? 0.42 : 1)
            .position(x: placement.center.x * stage.width, y: placement.center.y * stage.height)
            .zIndex(placement.zIndex + (isHighlighted ? 50 : 0))
            .transition(.asymmetric(
                insertion: .scale(scale: 0.9).combined(with: .opacity),
                removal: .opacity
            ))
            .onTapGesture { onSelect?(placement.slot) }
            .allowsHitTesting(onSelect != nil)
            .accessibilityHidden(isEcho)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(item.name)
            .accessibilityHint(onSelect == nil ? "" : "Swap the \(placement.slot.noun)")
            .accessibilityAddTraits(onSelect == nil ? [] : .isButton)
    }

    /// Used for the first layout pass, before the tag has been measured.
    static func estimatedTagSize(for text: String) -> CGSize {
        CGSize(width: CGFloat(text.count) * 6.6 + 42, height: 30)
    }

    /// The stage corner whose label would hide the least of the outfit. The
    /// collage fills the stage, but its corners are where it's thinnest (a
    /// shoulder, a strap); resting on the piece the label names reads as pinned
    /// to it, so that overlap costs half. Ties go to the corner nearest that piece.
    static func tagPosition(
        size: CGSize,
        naming slot: OutfitSlot,
        avoiding placements: [FlatLayPlacement],
        stage: CGSize
    ) -> CGPoint {
        let width = min(size.width, stage.width - 2 * tagInset)
        let half = CGSize(width: width / 2, height: size.height / 2)
        let corners = [
            CGPoint(x: tagInset + half.width, y: tagInset + half.height),
            CGPoint(x: stage.width - tagInset - half.width, y: tagInset + half.height),
            CGPoint(x: tagInset + half.width, y: stage.height - tagInset - half.height),
            CGPoint(x: stage.width - tagInset - half.width, y: stage.height - tagInset - half.height),
        ]
        let pieces = placements.map { placement in
            (
                weight: placement.slot == slot ? 0.5 : 1.0,
                frame: CGRect(
                    x: (placement.center.x - placement.size.x / 2) * stage.width,
                    y: (placement.center.y - placement.size.y / 2) * stage.height,
                    width: placement.size.x * stage.width,
                    height: placement.size.y * stage.height
                )
            )
        }
        let target = placements.first { $0.slot == slot }.map {
            CGPoint(x: $0.center.x * stage.width, y: $0.center.y * stage.height)
        }
        func cost(_ center: CGPoint) -> CGFloat {
            let label = CGRect(x: center.x - half.width, y: center.y - half.height, width: width, height: size.height)
            let hidden = pieces.reduce(0) { total, piece in
                let overlap = label.intersection(piece.frame)
                return total + (overlap.isNull ? 0 : overlap.width * overlap.height * piece.weight)
            }
            // A point of distance is worth far less than a point of hidden garment.
            let distance = target.map { hypot($0.x - center.x, $0.y - center.y) } ?? 0
            return hidden + distance * 0.01
        }
        return corners.min { cost($0) < cost($1) } ?? corners[0]
    }

    private static let tagInset: CGFloat = 8
}

#Preview("Signature look", traits: .sampleCloset) {
    @Previewable @State var highlighted: OutfitSlot?
    let snapshot = SampleCloset.snapshot()
    let look = SampleCloset.signatureLook
    let pieces = Dictionary(uniqueKeysWithValues: look.filledSlots.compactMap { slot in
        snapshot.items.first { $0.id == look[slot] }.map { (slot, $0) }
    })
    FlatLayView(
        pieces: pieces,
        highlightedSlot: highlighted,
        tag: .init(text: "Coat · not worn in 41 days", slot: .outerwear),
        onSelect: { slot in highlighted = highlighted == slot ? nil : slot }
    )
    .padding(Spacing.gutter)
    .background(Palette.ground)
}
