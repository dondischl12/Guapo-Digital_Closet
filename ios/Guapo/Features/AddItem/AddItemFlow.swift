import GuapoCore
import PhotosUI
import SwiftUI

/// Full-screen Add Item flow. Capture happens on a dark ground (the photo is
/// the subject); review switches to the light Atelier ground.
struct AddItemFlow: View {
    @Environment(\.dismiss) private var dismiss
    /// Built in init, not onAppear: the cover must never render empty.
    @State private var model: AddItemModel

    init(model: AddItemModel) {
        _model = State(initialValue: model)
    }

    var body: some View {
        AddItemContent(model: model, close: close)
    }

    private func close() {
        model.cancel()
        dismiss()
    }
}

private struct AddItemContent: View {
    let model: AddItemModel
    let close: () -> Void

    @Environment(ToastCenter.self) private var toasts
    @State private var pickerItems: [PhotosPickerItem] = []
    @State private var queue: [PhotosPickerItem] = []
    @State private var cameraShot = false
    @State private var showsCamera = false
    @State private var isConfirmingDiscard = false

    private var isDark: Bool { model.stage == .choosing || model.stage == .lifting }

    var body: some View {
        ZStack {
            (isDark ? Palette.night : Palette.ground).ignoresSafeArea()
            switch model.stage {
            case .choosing:
                choosing
                    .transition(.opacity)
            case .lifting:
                lifting
                    .transition(.opacity)
            case .review, .saving:
                review
                    .transition(.opacity.combined(with: .move(edge: .bottom)))
            }
        }
        .animation(.easeInOut(duration: 0.35), value: model.stage)
        .preferredColorScheme(isDark ? .dark : .light)
        .fullScreenCover(isPresented: $showsCamera) {
            CameraPicker(
                onCapture: { image in
                    showsCamera = false
                    cameraShot = true
                    model.process(image)
                },
                onCancel: { showsCamera = false }
            )
            .ignoresSafeArea()
        }
        .onChange(of: pickerItems) { _, items in
            guard !items.isEmpty else { return }
            pickerItems = []
            cameraShot = false
            queue = items + queue
            advance()
        }
    }

    private func advance() {
        guard !queue.isEmpty else { return }
        let next = queue.removeFirst()
        model.startOver()
        model.importPhoto { try await next.loadTransferable(type: Data.self) }
    }

    // MARK: Choosing

    private var choosing: some View {
        VStack(alignment: .leading, spacing: Spacing.l) {
            closeButton(onDark: true)

            VStack(alignment: .leading, spacing: Spacing.s) {
                Kicker("New piece", color: Palette.paper.opacity(0.6))
                EditorialTitle(lead: "Lay it ", emphasis: "flat", trail: ".", size: 44, color: Palette.paper)
                Text(
                    "Flat on the floor or on a hanger against a plain wall. Whole piece in frame, good light, no other clothes in the shot."
                )
                .font(Typography.body)
                .foregroundStyle(Palette.paper.opacity(0.72))
                .fixedSize(horizontal: false, vertical: true)
            }

            Spacer(minLength: Spacing.l)

            RoundedRectangle(cornerRadius: Radius.stage, style: .continuous)
                .strokeBorder(Palette.paper.opacity(0.22), style: StrokeStyle(lineWidth: 1.2, dash: [6, 7]))
                .background(
                    RadialGradient(
                        colors: [Palette.nightGlow, Palette.night],
                        center: .center, startRadius: 0, endRadius: 240
                    )
                    .clipShape(RoundedRectangle(cornerRadius: Radius.stage, style: .continuous))
                )
                .overlay {
                    Image(systemName: "hanger")
                        .font(.system(size: 54, weight: .ultraLight))
                        .foregroundStyle(Palette.paper.opacity(0.35))
                }
                .aspectRatio(FlatLayLayout.stageAspectRatio, contentMode: .fit)
                .frame(maxWidth: .infinity)
                .accessibilityHidden(true)

            if let problem = model.problem {
                HStack(alignment: .firstTextBaseline, spacing: Spacing.xs) {
                    AccentDot()
                    Text(problem).font(Typography.small)
                }
                .foregroundStyle(Palette.paper)
            }

            Spacer(minLength: Spacing.l)

            VStack(spacing: Spacing.s) {
                if CameraPicker.isAvailable {
                    Button {
                        showsCamera = true
                    } label: {
                        Label("Take a photo", systemImage: "camera")
                    }
                    .buttonStyle(.primaryCapsuleInverted)
                }
                if !queue.isEmpty {
                    Button("Continue with next photo") { advance() }.buttonStyle(.outlineCapsuleOnDark)
                }
                PhotosPicker(selection: $pickerItems, selectionBehavior: .ordered, matching: .images, photoLibrary: .shared()) {
                    Label("Choose one or more photos", systemImage: "photo.on.rectangle")
                }
                .buttonStyle(CameraPicker.isAvailable ? AnyButtonStyle(.outlineCapsuleOnDark) : AnyButtonStyle(.primaryCapsuleInverted))
            }
        }
        .padding(.horizontal, Spacing.gutter)
        .padding(.bottom, Spacing.m)
    }

    // MARK: Lifting

    private var lifting: some View {
        VStack(alignment: .leading) {
            // Loading from iCloud can stall; there's always a way out.
            closeButton(onDark: true)
            Spacer()
            VStack(spacing: Spacing.l) {
                ProgressView()
                    .tint(Palette.paper)
                    .controlSize(.large)
                Text("Lifting it off the background…")
                    .font(Typography.reason)
                    .foregroundStyle(Palette.paper.opacity(0.85))
            }
            .frame(maxWidth: .infinity)
            .accessibilityElement(children: .combine)
            Spacer()
        }
        .padding(.horizontal, Spacing.gutter)
    }

    // MARK: Review

    private var review: some View {
        @Bindable var model = model
        return ScrollView {
            VStack(alignment: .leading, spacing: Spacing.xl) {
                HStack {
                    Button {
                        if queue.isEmpty { model.startOver() } else { advance() }
                    } label: {
                        Label(queue.isEmpty ? "Retake" : "Skip", systemImage: "arrow.uturn.backward")
                    }
                    .buttonStyle(.quiet)
                    .disabled(model.stage == .saving)
                    Spacer()
                    if !queue.isEmpty { Text("\(queue.count) more").font(Typography.small) }
                    closeButton(onDark: false)
                }

                if let subject = model.subject, let preview = model.shownPreview {
                    LinenSurface(cornerRadius: Radius.stage)
                        .frame(height: 300)
                        .overlay {
                            Image(uiImage: preview)
                                .resizable()
                                .scaledToFit()
                                .garmentShadow()
                                .padding(Spacing.xl)
                                .animation(.easeOut(duration: 0.2), value: model.quarterTurns)
                        }
                        .overlay(alignment: .bottomLeading) {
                            if !subject.wasLifted, !model.usesStudio {
                                StageTag(text: "Background kept: couldn't separate it")
                                    .padding(Spacing.m)
                            }
                        }
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(
                            model.usesStudio ? "AI studio preview" : !subject.wasLifted ? "Your photo"
                                : model.keepsOriginalLook ? "Your photo, with the background removed"
                                : "Your photo, with the background removed, straightened and touched up"
                        )

                    HStack(spacing: Spacing.l) {
                        if subject.wasLifted {
                            Button {
                                model.keepsOriginalLook.toggle()
                            } label: {
                                Text("Original look")
                                    .underline(model.keepsOriginalLook)
                                    .foregroundStyle(model.keepsOriginalLook ? Palette.ink : Palette.taupe)
                            }
                            .accessibilityAddTraits(model.keepsOriginalLook ? .isSelected : [])
                            .accessibilityHint("Shows the cutout as you shot it, without the touch-up")
                        }
                        Button {
                            model.turn()
                        } label: {
                            Label("Rotate", systemImage: "rotate.right")
                                .foregroundStyle(Palette.taupe)
                        }
                        .accessibilityHint("Turns the piece a quarter turn clockwise")
                    }
                    .buttonStyle(.quiet)
                    .disabled(model.stage == .saving || model.usesStudio || model.rendering)
                    .padding(.top, -Spacing.m)

                    if model.supportsStudio, model.tagging != .running {
                        VStack(spacing: Spacing.xs) {
                            if model.studio != nil {
                                Toggle("Use AI studio photo", isOn: $model.usesStudio)
                                Text("Compare the logo, color and cut before saving.").font(Typography.small)
                            } else {
                                Button { model.reshoot() } label: {
                                    ProgressLabel(title: "AI studio reshoot", isWorking: model.rendering)
                                }.buttonStyle(.quiet).disabled(model.rendering)
                                Text("Sends a small copy of your photo to Cloudflare AI. Your original stays saved.")
                                    .font(Typography.small)
                            }
                        }.disabled(model.stage == .saving)
                    }

                    if subject.runsOffPhoto, !model.usesStudio {
                        HStack(alignment: .firstTextBaseline, spacing: Spacing.xs) {
                            AccentDot()
                            Text(
                                "Part of this piece is cut off at the photo's edge. "
                                    + "For the cleanest look, retake it with a little room around it."
                            )
                            .font(Typography.small)
                            .foregroundStyle(Palette.taupe)
                        }
                    }
                }

                taggingStatus

                if model.tagging != .running {
                    TagEditor(draft: $model.draft, showsIssues: model.triedToSave)
                        .disabled(model.stage == .saving)
                        .transition(.opacity)
                }

                if let problem = model.problem {
                    HStack(alignment: .firstTextBaseline, spacing: Spacing.xs) {
                        AccentDot()
                        Text(problem).font(Typography.small)
                    }
                }

                Button {
                    Task { await save() }
                } label: {
                    ProgressLabel(title: queue.isEmpty ? "Save to wardrobe" : "Save and continue", isWorking: model.stage == .saving)
                }
                .buttonStyle(.primaryCapsule)
                .disabled(model.tagging == .running || model.stage == .saving || model.rendering)
                if cameraShot, queue.isEmpty {
                    Button("Save and take another") { Task { await save(again: true) } }
                        .buttonStyle(.quiet).disabled(model.tagging == .running || model.stage == .saving || model.rendering)
                }
            }
            .padding(.horizontal, Spacing.gutter)
            .padding(.vertical, Spacing.m)
            .animation(.easeInOut(duration: 0.3), value: model.tagging)
        }
        .scrollDismissesKeyboard(.interactively)
        .interactiveDismissDisabled(true)
    }

    @ViewBuilder
    private var taggingStatus: some View {
        switch model.tagging {
        case .running:
            HStack(spacing: Spacing.s) {
                ProgressView().tint(Palette.taupe)
                Text("Reading the details…")
                    .font(Typography.reason)
                    .foregroundStyle(Palette.ink)
                Spacer()
                Button("Fill in myself") { model.tagManually() }
                    .buttonStyle(.quiet)
            }
        case .done:
            Text("Filled in from the photo. Fix anything that's off, then save.")
                .font(Typography.small)
                .foregroundStyle(Palette.taupe)
        case let .failed(message):
            VStack(alignment: .leading, spacing: Spacing.xs) {
                HStack(alignment: .firstTextBaseline, spacing: Spacing.xs) {
                    AccentDot()
                    Text("\(message) You can fill it in yourself.")
                        .font(Typography.small)
                }
                Button("Try tagging again") { model.retryTagging() }.disabled(model.rendering)
                    .buttonStyle(.quiet)
            }
        }
    }

    private func closeButton(onDark: Bool) -> some View {
        Button {
            if model.stage == .review { isConfirmingDiscard = true } else { close() }
        } label: {
            Image(systemName: "xmark")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(onDark ? Palette.paper : Palette.ink)
                .frame(width: Metrics.minTapTarget, height: Metrics.minTapTarget)
                .background(Circle().fill(onDark ? Palette.paper.opacity(0.12) : Palette.paper))
        }
        .buttonStyle(.plain)
        .disabled(model.stage == .saving)
        .accessibilityLabel("Close")
        .confirmationDialog("Discard this piece?", isPresented: $isConfirmingDiscard, titleVisibility: .visible) {
            Button("Discard", role: .destructive) { close() }
        }
    }

    private func save(again: Bool = false) async {
        if let saved = await model.save() {
            toasts.show("Added \(saved.name)")
            if !queue.isEmpty {
                advance()
            } else if again {
                model.startOver()
                showsCamera = true
            } else {
                close()
            }
        }
    }
}

#Preview {
    let app = AppModel.preview()
    AddItemFlow(model: AddItemModel(
        backend: app.backend,
        closet: app.closet,
        images: app.images,
        ownerID: DemoBackend.demoUserID
    ))
    .appEnvironment(app)
}
