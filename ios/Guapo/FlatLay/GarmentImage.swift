import GuapoCore
import SwiftUI
import UIKit

/// A garment's transparent cutout, loaded through `ImageStore`.
///
/// Sample-closet pieces (no photo) and failed loads draw a fabric swatch;
/// a loading piece is a quiet linen block, so the layout never jumps.
struct GarmentImage: View {
    let item: Item

    @Environment(ImageStore.self) private var images
    @State private var loaded: UIImage?
    @State private var failed = false

    var body: some View {
        let image = loaded ?? images.cachedImage(for: item.cutoutPath)
        ZStack {
            if let image {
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
            loaded = result
            failed = result == nil
        }
    }

    private struct TaskID: Equatable {
        let path: String
        let retry: Int
    }
}
