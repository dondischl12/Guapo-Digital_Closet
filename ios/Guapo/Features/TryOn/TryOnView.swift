import GuapoCore
import SwiftUI

/// v2: see a look on your own photo. A placeholder that says what's coming,
/// rather than a fake demo.
struct TryOnView: View {
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.xl) {
                    VStack(alignment: .leading, spacing: Spacing.xs) {
                        Kicker("Try-on · v2")
                        EditorialTitle(lead: "See it on ", emphasis: "you")
                        Text("Pick a look and see it on a photo of yourself before you get dressed.")
                            .font(Typography.body)
                            .foregroundStyle(Palette.taupe)
                            .fixedSize(horizontal: false, vertical: true)
                    }

                    LinenSurface(cornerRadius: Radius.stage)
                        .aspectRatio(FlatLayLayout.stageAspectRatio, contentMode: .fit)
                        .overlay {
                            Image(systemName: "figure.stand")
                                .font(.system(size: 120, weight: .ultraLight))
                                .foregroundStyle(Palette.taupe.opacity(0.35))
                        }
                        .overlay(alignment: .topLeading) {
                            StageTag(text: "In the works")
                                .padding(Spacing.m)
                        }
                        .accessibilityHidden(true)

                    PaperCard(padding: Spacing.l) {
                        VStack(alignment: .leading, spacing: Spacing.s) {
                            Kicker("What it will need")
                            ForEach(Self.steps, id: \.self) { step in
                                HStack(alignment: .firstTextBaseline, spacing: Spacing.s) {
                                    Text("—").foregroundStyle(Palette.taupe)
                                    Text(step)
                                }
                                .font(Typography.body)
                                .foregroundStyle(Palette.ink)
                            }
                        }
                    }
                }
                .padding(.horizontal, Spacing.gutter)
                .padding(.top, Spacing.s)
                .padding(.bottom, Spacing.l)
            }
            .clearsTabBar()
            .background(Palette.ground)
            .toolbarVisibility(.hidden, for: .navigationBar)
        }
    }

    private static let steps = [
        "Two or three full-length photos of you, against a plain wall",
        "Your fit profile, so proportions stay true",
        "Pieces photographed in Wardrobe, which you're already doing",
    ]
}

#Preview {
    TryOnView()
}
