import GuapoCore
import PhotosUI
import SwiftUI

/// Mirror check: take or pick a fit pic, say what you're wearing, and read
/// numbered notes pinned to the photo. The photo is never kept.
struct FitCheckFlow: View {
    @State private var model: FitCheckModel

    @Environment(AppModel.self) private var app
    @Environment(ToastCenter.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var pickerItem: PhotosPickerItem?
    @State private var showsCamera = false
    @State private var showsPieces = false

    init(model: FitCheckModel) {
        _model = State(initialValue: model)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.l) {
                    VStack(alignment: .leading, spacing: Spacing.xs) {
                        Kicker("Mirror check")
                        EditorialTitle(lead: "How does it ", emphasis: "sit?", size: 32)
                    }
                    content
                }
                .padding(.horizontal, Spacing.gutter)
                .padding(.bottom, Spacing.xl)
            }
            .background(Palette.ground)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button {
                        model.cancel()
                        dismiss()
                    } label: {
                        Image(systemName: "xmark")
                    }
                    .accessibilityLabel("Close")
                }
            }
            .animation(.easeInOut(duration: 0.3), value: model.stage)
        }
        .fullScreenCover(isPresented: $showsCamera) {
            CameraPicker(
                onCapture: { image in
                    showsCamera = false
                    model.usePhoto(image)
                },
                onCancel: { showsCamera = false }
            )
            .ignoresSafeArea()
        }
        .sheet(isPresented: $showsPieces) {
            FitCheckPiecePicker(model: model)
                .presentationDetents([.large])
                .presentationCornerRadius(Radius.sheet)
                .presentationBackground(Palette.ground)
        }
        .onChange(of: pickerItem) { _, item in
            guard let item else { return }
            pickerItem = nil
            model.usePhoto { try await item.loadTransferable(type: Data.self) }
        }
        .onDisappear { model.cancel() }
    }

    @ViewBuilder
    private var content: some View {
        switch model.stage {
        case .capture:
            capture
        case .preparing:
            ProgressView().tint(Palette.taupe).frame(maxWidth: .infinity, minHeight: 200)
        case .details:
            details
        case .checking:
            checking
        case let .result(result):
            FitCheckResultView(model: model, result: result, isDemo: app.isDemo) {
                model.cancel()
                dismiss()
            }
        case let .failed(error):
            failed(error)
        }
    }

    // MARK: Stages

    private var capture: some View {
        VStack(alignment: .leading, spacing: Spacing.l) {
            Text("""
            A full-length mirror photo works best. You'll get a verdict and a few numbered notes \
            on proportion, color and fit, read against your fit profile. The photo isn't kept.
            """)
            .font(Typography.body)
            .foregroundStyle(Palette.taupe)
            .fixedSize(horizontal: false, vertical: true)
            VStack(spacing: Spacing.s) {
                if CameraPicker.isAvailable {
                    Button {
                        showsCamera = true
                    } label: {
                        Label("Take a photo", systemImage: "camera")
                    }
                    .buttonStyle(.primaryCapsule)
                }
                PhotosPicker(selection: $pickerItem, matching: .images, photoLibrary: .shared()) {
                    Label("Choose from library", systemImage: "photo.on.rectangle")
                }
                .buttonStyle(CameraPicker.isAvailable ? AnyButtonStyle(.outlineCapsule) : AnyButtonStyle(.primaryCapsule))
            }
        }
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: Spacing.l) {
            HStack(alignment: .top, spacing: Spacing.m) {
                photoView(height: 200)
                    .frame(width: 150)
                VStack(alignment: .leading, spacing: Spacing.xs) {
                    Kicker("Wearing")
                    if model.selectedItems.isEmpty {
                        Text("Nothing named yet. The check still works; naming pieces lets it save notes to them.")
                            .font(Typography.small)
                            .foregroundStyle(Palette.taupe)
                            .fixedSize(horizontal: false, vertical: true)
                    } else {
                        ForEach(model.selectedItems) { item in
                            Text(item.name)
                                .font(Typography.small)
                                .foregroundStyle(Palette.ink)
                                .lineLimit(2)
                        }
                    }
                    Button("Change") { showsPieces = true }
                        .buttonStyle(.quiet)
                }
            }

            VStack(alignment: .leading, spacing: Spacing.s) {
                Kicker("Where to")
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: Spacing.xs) {
                        ForEach(Occasion.allCases) { occasion in
                            ChoiceChip(title: occasion.label, isSelected: model.occasion == occasion) {
                                model.occasion = model.occasion == occasion ? nil : occasion
                            }
                        }
                    }
                }
                .scrollClipDisabled()
            }

            VStack(spacing: Spacing.s) {
                Button("Check my fit") { model.check() }
                    .buttonStyle(.primaryCapsule)
                Button("Use a different photo") { model.startOver() }
                    .buttonStyle(.quiet)
            }
        }
    }

    private var checking: some View {
        VStack(spacing: Spacing.l) {
            photoView(height: 360)
                .overlay {
                    RoundedRectangle(cornerRadius: Radius.card, style: .continuous)
                        .fill(Palette.ground.opacity(0.45))
                }
            VStack(spacing: Spacing.s) {
                ProgressView().tint(Palette.taupe)
                Text("Reading the fit…")
                    .font(Typography.reason)
                    .foregroundStyle(Palette.taupe)
            }
            .accessibilityElement(children: .combine)
        }
        .frame(maxWidth: .infinity)
    }

    private func failed(_ error: UserFacingError) -> some View {
        VStack(alignment: .leading, spacing: Spacing.l) {
            if model.photo != nil { photoView(height: 240) }
            Text(error.message)
                .font(Typography.body)
                .foregroundStyle(Palette.ink)
                .fixedSize(horizontal: false, vertical: true)
            VStack(spacing: Spacing.s) {
                if model.photo != nil, error.isRetryable {
                    Button("Try again") { model.check() }
                        .buttonStyle(.primaryCapsule)
                }
                Button("Use a different photo") { model.startOver() }
                    .buttonStyle(.outlineCapsule)
            }
        }
    }

    @ViewBuilder
    private func photoView(height: CGFloat) -> some View {
        if let photo = model.photo {
            Image(decorative: photo.image, scale: 1)
                .resizable()
                .scaledToFill()
                .frame(maxWidth: .infinity)
                .frame(height: height)
                .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
                .accessibilityLabel("Your fit photo")
        }
    }
}

// MARK: - Result

/// The verdict, the photo with numbered pins, and the notes they point to.
private struct FitCheckResultView: View {
    let model: FitCheckModel
    let result: FitCheckResult
    let isDemo: Bool
    let done: () -> Void

    @Environment(ToastCenter.self) private var toasts

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.l) {
            VStack(alignment: .leading, spacing: Spacing.xs) {
                HStack(spacing: Spacing.xs) {
                    Circle()
                        .fill(verdictColor)
                        .frame(width: 8, height: 8)
                        .accessibilityHidden(true)
                    Kicker(result.verdict.label, color: Palette.ink)
                }
                Text(result.headline)
                    .font(Typography.reason)
                    .foregroundStyle(Palette.ink)
                    .fixedSize(horizontal: false, vertical: true)
                if isDemo {
                    Text("Demo mode: this is sample feedback, not a read of your photo.")
                        .font(Typography.small)
                        .foregroundStyle(Palette.taupe)
                }
            }
            .accessibilityElement(children: .combine)

            if let photo = model.photo {
                PinnedPhoto(photo: photo, points: result.points)
            }

            VStack(alignment: .leading, spacing: Spacing.m) {
                ForEach(result.points) { point in
                    pointRow(point)
                }
            }

            if !result.notes.isEmpty { notesSection }

            VStack(spacing: Spacing.s) {
                Button("Done", action: done)
                    .buttonStyle(.primaryCapsule)
                Button("Check another fit") { model.startOver() }
                    .buttonStyle(.quiet)
            }
        }
    }

    private var verdictColor: Color {
        switch result.verdict {
        case .works: Palette.ink
        case .adjust: Palette.accent
        case .skip: Palette.accent
        }
    }

    private func pointRow(_ point: FitPoint) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s) {
            PinBadge(number: point.number, kind: point.kind)
                .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 5 }
            VStack(alignment: .leading, spacing: Spacing.xxs) {
                Text(point.title)
                    .font(Typography.bodyEmphasis)
                    .foregroundStyle(Palette.ink)
                Text(point.detail)
                    .font(Typography.body)
                    .foregroundStyle(Palette.ink)
                    .fixedSize(horizontal: false, vertical: true)
                if let fix = point.fix {
                    // An arrow, not a "Try:" label: the model writes fixes as
                    // actions, and one that starts "Try…" would read "Try: Try…".
                    Text("\(Image(systemName: "arrow.turn.down.right")) \(fix)")
                        .font(Typography.body)
                        .foregroundStyle(Palette.accent)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Self.spoken(point))
    }

    /// The whole point read aloud: a label on a combined element would
    /// replace its text, and VoiceOver would hear only the title.
    static func spoken(_ point: FitPoint) -> String {
        let kind = point.kind == .issue ? "To fix" : "Works"
        let title = point.title.last?.isPunctuation == true ? point.title : point.title + "."
        var parts = ["\(point.number). \(kind): \(title)", point.detail]
        if let fix = point.fix { parts.append("Fix: \(fix)") }
        return parts.joined(separator: " ")
    }

    private var notesSection: some View {
        VStack(alignment: .leading, spacing: Spacing.s) {
            Hairline()
            Kicker("Worth remembering")
            ForEach(result.notes) { note in
                PaperCard {
                    VStack(alignment: .leading, spacing: Spacing.xs) {
                        Text(note.note)
                            .font(Typography.body)
                            .foregroundStyle(Palette.ink)
                            .fixedSize(horizontal: false, vertical: true)
                        let saved = model.savedNotes.contains(note.id)
                        Button {
                            Task { await save(note) }
                        } label: {
                            Label(
                                saved ? "Saved to \(model.noteTarget(note))" : "Save to \(model.noteTarget(note))",
                                systemImage: saved ? "checkmark" : "plus"
                            )
                        }
                        .buttonStyle(.quiet)
                        .disabled(saved || model.savingNote != nil)
                    }
                }
            }
        }
    }

    private func save(_ note: FitNoteSuggestion) async {
        do {
            try await model.save(note)
        } catch {
            toasts.show(.from(error, while: "save that note"))
        }
    }
}

/// The photo at its own aspect ratio, with numbered pins where the notes point.
private struct PinnedPhoto: View {
    let photo: ModelPhoto
    let points: [FitPoint]

    var body: some View {
        Image(decorative: photo.image, scale: 1)
            .resizable()
            .aspectRatio(photo.aspectRatio, contentMode: .fit)
            .overlay {
                GeometryReader { proxy in
                    ForEach(points) { point in
                        PinBadge(number: point.number, kind: point.kind, size: 28)
                            .position(
                                x: inset(point.x) * proxy.size.width,
                                y: inset(point.y) * proxy.size.height
                            )
                    }
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Your fit photo, with \(points.count) numbered points")
    }

    /// Keeps a pin fully on the photo even at the very edge.
    private func inset(_ value: Double) -> Double {
        min(0.95, max(0.05, value))
    }
}

/// A numbered circle: terracotta for something to fix, ink for what works.
private struct PinBadge: View {
    let number: Int
    let kind: FitPoint.Kind
    var size: CGFloat = 22

    var body: some View {
        Text("\(number)")
            .font(.system(size: size * 0.5, weight: .semibold, design: .rounded))
            .foregroundStyle(Palette.paper)
            .frame(width: size, height: size)
            .background(Circle().fill(kind == .issue ? Palette.accent : Palette.ink))
            .overlay(Circle().strokeBorder(Palette.paper, lineWidth: 2))
            .shadow(color: Palette.shadowTint.opacity(0.25), radius: 4, y: 2)
            .dynamicTypeSize(...DynamicTypeSize.xxLarge)
            .accessibilityHidden(true)
    }
}

// MARK: - Pieces

/// What you're wearing, picked from the closet (up to eight pieces).
private struct FitCheckPiecePicker: View {
    let model: FitCheckModel

    @Environment(ClosetStore.self) private var closet
    @Environment(\.dismiss) private var dismiss

    private let columns = [GridItem(.adaptive(minimum: 100), spacing: Spacing.s)]

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.l) {
                    ForEach(GarmentCategory.allCases, id: \.self) { category in
                        let items = closet.items.filter { $0.category == category }
                        if !items.isEmpty {
                            VStack(alignment: .leading, spacing: Spacing.s) {
                                Kicker(category.label)
                                LazyVGrid(columns: columns, spacing: Spacing.s) {
                                    ForEach(items) { item in tile(item) }
                                }
                            }
                        }
                    }
                }
                .padding(Spacing.gutter)
            }
            .background(Palette.ground)
            .navigationTitle("What you're wearing")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
    }

    private func tile(_ item: Item) -> some View {
        let selected = model.isSelected(item)
        return Button {
            model.toggle(item)
        } label: {
            VStack(alignment: .leading, spacing: Spacing.xs) {
                GarmentImage(item: item)
                    .frame(height: 90)
                    .frame(maxWidth: .infinity)
                    .padding(Spacing.xs)
                    .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Palette.paper))
                    .overlay(
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .strokeBorder(selected ? Palette.ink : Color.clear, lineWidth: 2)
                    )
                    .overlay(alignment: .topTrailing) {
                        if selected {
                            Image(systemName: "checkmark.circle.fill")
                                .foregroundStyle(Palette.ink)
                                .padding(Spacing.xs)
                        }
                    }
                Text(item.name)
                    .font(Typography.small)
                    .foregroundStyle(Palette.ink)
                    .lineLimit(2, reservesSpace: true)
                    .multilineTextAlignment(.leading)
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(item.name)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
