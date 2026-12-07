import GuapoCore
import PhotosUI
import SwiftUI

/// Pick an outfit photo; get the closest look from your closet and what it's missing.
struct InspoSheet: View {
    /// Held in `@State` so a redraw of Today (which rebuilds this sheet's
    /// view value) doesn't swap in a fresh model mid-match.
    @State private var model: InspoModel

    @Environment(TodayModel.self) private var today
    @Environment(\.dismiss) private var dismiss
    @State private var pickerItem: PhotosPickerItem?

    init(model: InspoModel) {
        _model = State(initialValue: model)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.l) {
                HStack(alignment: .top) {
                    VStack(alignment: .leading, spacing: Spacing.xs) {
                        Kicker("Inspo")
                        EditorialTitle(lead: "Find it in your ", emphasis: "closet", size: 32)
                    }
                    Spacer(minLength: Spacing.s)
                    Button {
                        model.cancel()
                        dismiss()
                    } label: {
                        Image(systemName: "xmark").font(.system(size: 15, weight: .semibold))
                    }
                    .buttonStyle(.ghostCircle)
                    .accessibilityLabel("Close")
                }
                content
            }
            .padding(Spacing.gutter)
        }
        .animation(.easeInOut(duration: 0.3), value: model.stage)
        .onChange(of: pickerItem) { _, item in
            guard let item else { return }
            pickerItem = nil
            model.match { try await item.loadTransferable(type: Data.self) }
        }
        .onDisappear { model.cancel() }
    }

    @ViewBuilder
    private var content: some View {
        switch model.stage {
        case .choosing:
            choosing
        case .matching:
            matching
        case let .matched(match):
            matched(match)
        case let .failed(error):
            failed(error)
        }
    }

    private var choosing: some View {
        VStack(alignment: .leading, spacing: Spacing.l) {
            Text(Copy.inspoIntro)
                .font(Typography.body)
                .foregroundStyle(Palette.taupe)
                .fixedSize(horizontal: false, vertical: true)
            picker(title: "Choose a photo", prominent: true)
        }
    }

    private var matching: some View {
        VStack(spacing: Spacing.l) {
            thumbnail(height: 220)
            VStack(spacing: Spacing.s) {
                ProgressView().tint(Palette.taupe)
                Text("Looking through your closet…")
                    .font(Typography.reason)
                    .foregroundStyle(Palette.taupe)
            }
            .accessibilityElement(children: .combine)
        }
        .frame(maxWidth: .infinity)
    }

    private func matched(_ match: InspoModel.Match) -> some View {
        VStack(alignment: .leading, spacing: Spacing.m) {
            if let look = match.look {
                HStack(alignment: .top, spacing: Spacing.s) {
                    thumbnail(height: 150)
                        .frame(width: 112)
                    VStack(alignment: .leading, spacing: Spacing.xs) {
                        let title = Copy.titleParts(look.name)
                        EditorialTitle(lead: title.lead, emphasis: title.emphasis, size: 26)
                        Text(look.reason)
                            .font(Typography.small)
                            .foregroundStyle(Palette.ink)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                FlatLayView(pieces: today.pieces(of: look.look))
            } else {
                thumbnail(height: 220)
                Text("Nothing in your closet comes close to this one yet.")
                    .font(Typography.reason)
                    .foregroundStyle(Palette.ink)
            }
            if let readAs = match.readAs {
                Text(readAs)
                    .font(Typography.small)
                    .foregroundStyle(Palette.taupe)
            }
            if !match.missing.isEmpty { missing(match.missing) }
            VStack(spacing: Spacing.s) {
                if let look = match.look {
                    Button("Wear this today") {
                        today.adopt(look)
                        dismiss()
                    }
                    .buttonStyle(.primaryCapsule)
                }
                picker(title: "Try another photo", prominent: match.look == nil)
            }
            .padding(.top, Spacing.s)
        }
    }

    private func missing(_ missing: [StyleResponse.Missing]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            Kicker("What it's missing")
            ForEach(Array(missing.enumerated()), id: \.offset) { _, entry in
                HStack(alignment: .firstTextBaseline, spacing: Spacing.xs) {
                    AccentDot()
                    Text(entry.description.capitalizedFirst)
                        .font(Typography.body)
                        .foregroundStyle(Palette.ink)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
            }
        }
    }

    private func failed(_ error: UserFacingError) -> some View {
        VStack(alignment: .leading, spacing: Spacing.l) {
            if model.photo != nil { thumbnail(height: 180) }
            Text(error.message)
                .font(Typography.body)
                .foregroundStyle(Palette.ink)
                .fixedSize(horizontal: false, vertical: true)
            picker(title: "Try another photo", prominent: true)
        }
    }

    @ViewBuilder
    private func thumbnail(height: CGFloat) -> some View {
        if let photo = model.photo {
            Image(uiImage: photo)
                .resizable()
                .scaledToFill()
                .frame(maxWidth: .infinity)
                .frame(height: height)
                .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
                .accessibilityLabel("Your inspo photo")
        } else {
            LinenSurface(cornerRadius: Radius.card)
                .frame(height: height)
        }
    }

    private func picker(title: String, prominent: Bool) -> some View {
        PhotosPicker(selection: $pickerItem, matching: .images, photoLibrary: .shared()) {
            Label(title, systemImage: "photo.on.rectangle")
        }
        .buttonStyle(prominent ? AnyButtonStyle(.primaryCapsule) : AnyButtonStyle(.outlineCapsule))
    }
}
