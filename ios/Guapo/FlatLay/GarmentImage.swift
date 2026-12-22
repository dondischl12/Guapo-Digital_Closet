import GuapoCore
import SwiftUI
import UIKit

/// A garment's transparent cutout, loaded through `ImageStore`.
///
/// Sample-closet pieces (no photo) and failed loads draw a fabric swatch;
/// a loading piece is a quiet linen block, so the layout never jumps.
struct GarmentImage: View {
    let item: Item
    /// A thin white border hugging the cutout, like a die-cut sticker on an
    /// outfit board. The border is in points, so it stays thin at any size.
    var stickerOutline: CGFloat = 0

    @Environment(ImageStore.self) private var images
    @State private var loaded: UIImage?
    @State private var loadedPath: String?
    @State private var failed = false

    var body: some View {
        let image = images.cachedImage(for: item.cutoutPath) ?? (loadedPath == item.cutoutPath ? loaded : nil)
        ZStack {
            if let image {
                if stickerOutline > 0 {
                    // The cutout's silhouette in white, nudged out in eight directions.
                    ForEach(Self.outlineOffsets, id: \.self) { direction in
                        Image(uiImage: image)
                            .renderingMode(.template)
                            .resizable()
                            .scaledToFit()
                            .foregroundStyle(.white)
                            .offset(x: direction.across * stickerOutline, y: direction.down * stickerOutline)
                    }
                    .transition(.opacity)
                }
                Image(uiImage: image)
                    .resizable()
                    .interpolation(.high)
                    .scaledToFit()
                    .transition(.opacity)
            } else if failed || ImageStore.isPlaceholder(item.cutoutPath) {
                SwatchPlaceholder(item: item)
            } else {
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .fill(Palette.linenMid.opacity(0.55))
            }
        }
        .animation(.easeOut(duration: 0.2), value: image != nil)
        // The retry token re-runs a failed load after pull to refresh or a return to the app.
        .task(id: TaskID(path: item.cutoutPath, retry: images.retryToken)) {
            guard images.cachedImage(for: item.cutoutPath) == nil,
                  !ImageStore.isPlaceholder(item.cutoutPath)
            else { return }
            failed = false
            let result = await images.image(for: item.cutoutPath)
            guard !Task.isCancelled else { return }
            loadedPath = item.cutoutPath
            loaded = result
            failed = result == nil
        }
    }

    private struct Direction: Hashable {
        let across: CGFloat
        let down: CGFloat
    }

    private static let outlineOffsets: [Direction] = [
        Direction(across: 1, down: 0), Direction(across: -1, down: 0), Direction(across: 0, down: 1), Direction(across: 0, down: -1),
        Direction(across: 0.71, down: 0.71), Direction(across: -0.71, down: 0.71),
        Direction(across: 0.71, down: -0.71), Direction(across: -0.71, down: -0.71),
    ]

    private struct TaskID: Equatable {
        let path: String
        let retry: Int
    }
}
