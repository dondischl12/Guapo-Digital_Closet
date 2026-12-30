import GuapoCore
import SwiftUI

/// One piece: its cutout, its facts, how it fits you, and what to do with it.
struct ItemDetailView: View {
    let itemID: UUID

    @Environment(AppModel.self) private var app
    @Environment(TodayModel.self) private var todayModel
    @Environment(ClosetStore.self) private var closet
    @Environment(ImageStore.self) private var images
    @Environment(ToastCenter.self) private var toasts
    @Environment(\.dismiss) private var dismiss

    @State private var candidate: CutoutPicture?
    @State private var studioBusy = false
    @State private var isEditing = false
    @State private var isConfirmingDelete = false
    @State private var isDeleting = false
    @State private var fitNotes = ""
    @FocusState private var isEditingNotes: Bool

    var body: some View {
        Group {
            if let item = closet.item(itemID) {
                content(item)
            } else {
                // Deleted (here or on another device) while open.
                Text("This piece is no longer in your closet.")
                    .font(Typography.body)
                    .foregroundStyle(Palette.taupe)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(Palette.ground)
        .navigationBarTitleDisplayMode(.inline)
    }

    private func studioControls(_ item: Item, provider: any StudioBackend) -> some View {
        VStack(spacing: Spacing.s) {
            if let candidate {
                Image(uiImage: candidate.preview).resizable().scaledToFit().frame(height: 240)
                    .accessibilityLabel("Studio preview")
                Text("Compare the color, logo and shape with the photo above.").font(Typography.small)
                Button("Use studio photo") {
                    Task { await saveStudio(candidate, item: item) }
                }.buttonStyle(.outlineCapsule)
                Button("Keep current photo") { self.candidate = nil }.buttonStyle(.quiet)
            } else {
                Button("AI studio reshoot") {
                    Task {
                        guard !studioBusy else { return }
                        studioBusy = true
                        defer { studioBusy = false }
                        do {
                            let original = try await app.backend.downloadPhoto(at: item.imagePath)
                            candidate = try await AddItemModel.render(original, via: provider)
                        } catch {
                            toasts.show("Studio couldn't make a clean version. Your photo is unchanged.")
                        }
                    }
                }.buttonStyle(.outlineCapsule)
                Text("Sends a small copy of the original to Cloudflare AI. Preview before saving.").font(Typography.small)
            }
            if studioBusy { ProgressView() }
        }.disabled(studioBusy)
    }

    private func saveStudio(_ photo: CutoutPicture, item: Item) async {
        guard !studioBusy else { return }
        studioBusy = true
        defer { studioBusy = false }
        do {
            guard let png = await AddItemModel.stored(photo.png, quarterTurns: 0) else { throw SubjectLiftError.encodingFailed }
            let path = try await closet.saveStudio(png, for: item)
            images.store(png, preview: photo.preview, for: path)
            images.forget([item.cutoutPath])
            candidate = nil
            toasts.show("Studio photo saved")
        } catch {
            toasts.show("Couldn't save this photo. Refresh and try again.")
        }
    }

    private func content(_ item: Item) -> some View {
        let today = CalendarDay.today()
        let stats = closet.stats(for: item.id)
        return ScrollView {
            VStack(alignment: .leading, spacing: Spacing.xl) {
                LinenSurface(cornerRadius: Radius.stage)
                    .frame(height: 340)
                    .overlay {
                        GarmentImage(item: item)
                            .aspectRatio(images.aspectRatio(for: item), contentMode: .fit)
                            .garmentShadow()
                            .rotationEffect(.degrees(-2))
                            .padding(Spacing.xl)
                    }
                    .overlay(alignment: .topLeading) {
                        if Freshness.isStale(item, stats: stats, today: today), item.isAvailable {
                            StageTag(text: Copy.cardSubtitle(for: item, stats: stats, today: today))
                                .padding(Spacing.m)
                        }
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("Photo of \(item.name)")

                VStack(alignment: .leading, spacing: Spacing.xs) {
                    Kicker([Layering.role(of: item).category.label, item.subcategory].compactMap(\.self).joined(separator: " · "))
                    EditorialTitle(name: item.name, size: 34)
                    Text(
                        [Copy.wearCount(stats?.wearCount ?? 0), Copy.lastWorn(stats, today: today)]
                            .compactMap(\.self)
                            .joined(separator: " · ")
                    )
                    .font(Typography.body)
                    .foregroundStyle(Palette.taupe)
                }

                if let studio = app.backend as? any StudioBackend { studioControls(item, provider: studio) }

                if item.isAvailable {
                    Button {
                        todayModel.pin(item)
                        dismiss()
                        app.selectedTab = .today
                    } label: {
                        Label("Build a look around this", systemImage: "sparkles")
                    }
                    .buttonStyle(.primaryCapsule)
                    .accessibilityHint("Styles today's looks around this piece")
                }

                statusPicker(item)
                fitNotesSection(item)
                facts(item)

                VStack(spacing: Spacing.s) {
                    Button("Edit details") { isEditing = true }
                        .buttonStyle(.outlineCapsule)
                    Button(role: .destructive) {
                        isConfirmingDelete = true
                    } label: {
                        Text(isDeleting ? "Deleting…" : "Delete this piece")
                    }
                    .buttonStyle(QuietButtonStyle(color: Palette.accent))
                    .disabled(isDeleting)
                }
            }
            .padding(.horizontal, Spacing.gutter)
            .padding(.vertical, Spacing.m)
        }
        .scrollDismissesKeyboard(.interactively)
        .clearsTabBar()
        .sheet(isPresented: $isEditing) {
            EditItemSheet(item: item)
        }
        .confirmationDialog(
            "Delete \(item.name)?",
            isPresented: $isConfirmingDelete,
            titleVisibility: .visible
        ) {
            Button("Delete", role: .destructive) { Task { await delete(item) } }
        } message: {
            Text("Its photos and wear history go too. This can't be undone.")
        }
        .onAppear { fitNotes = item.fitNotes ?? "" }
        .onChange(of: item.fitNotes) { _, saved in
            if !isEditingNotes { fitNotes = saved ?? "" }
        }
    }

    // MARK: Sections

    private func statusPicker(_ item: Item) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s) {
            Kicker("Status")
            // Wraps at large text sizes instead of truncating "Availa…".
            FlowLayout {
                ForEach(ItemStatus.allCases) { status in
                    ChoiceChip(title: status.label, isSelected: item.status == status) {
                        Task { await setStatus(status, for: item) }
                    }
                }
            }
            if item.status != .available {
                Text("Today's looks skip pieces that are \(item.status == .laundry ? "in the wash" : "stored").")
                    .font(Typography.small)
                    .foregroundStyle(Palette.taupe)
            }
        }
    }

    private func fitNotesSection(_ item: Item) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s) {
            HStack {
                Kicker("Fit notes")
                Spacer()
                if isEditingNotes {
                    Button("Save") {
                        isEditingNotes = false
                    }
                    .buttonStyle(.quiet)
                }
            }
            TextField("How does it fit you?", text: $fitNotes, axis: .vertical)
                .font(Typography.body)
                .lineLimit(1...8)
                .focused($isEditingNotes)
            Hairline()
        }
        .onChange(of: isEditingNotes) { _, editing in
            if !editing { Task { await saveFitNotes(for: item) } }
        }
    }

    private func facts(_ item: Item) -> some View {
        PaperCard {
            VStack(alignment: .leading, spacing: 0) {
                factRow("Colors") {
                    HStack(spacing: Spacing.xxs) {
                        ForEach(item.colors, id: \.self) { color in
                            ColorSwatch(color: color, size: 18)
                        }
                        Text(item.colors.map(\.label).joined(separator: ", "))
                    }
                }
                factRow("Pattern", item.pattern?.label)
                factRow("Fit", item.fit?.label)
                factRow("Formality", item.formality.map(Formality.label))
                factRow("Warmth", item.warmth.map(Warmth.label))
                factRow(
                    "Seasons",
                    item.seasons.isEmpty ? nil : Season.allCases.filter(item.seasons.contains).map(\.label).joined(separator: ", ")
                )
                factRow("Vibe", item.vibes.isEmpty ? nil : item.vibes.map(\.label).joined(separator: ", "))
                factRow("Fabric", item.fabric?.capitalizedFirst)
                factRow("Brand", item.brand)
                if item.category == .shoes {
                    factRow("Photo", item.singleShoe ? "One shoe, drawn as a pair" : "A pair")
                }
            }
        }
    }

    @ViewBuilder
    private func factRow(_ label: String, _ value: String?) -> some View {
        if let value {
            factRow(label) { Text(value) }
        }
    }

    private func factRow(_ label: String, @ViewBuilder value: () -> some View) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label)
                .foregroundStyle(Palette.taupe)
            Spacer(minLength: Spacing.m)
            value()
                .foregroundStyle(Palette.ink)
                .multilineTextAlignment(.trailing)
        }
        .font(Typography.body)
        .padding(.vertical, Spacing.s)
        .accessibilityElement(children: .combine)
    }

    // MARK: Actions

    private func setStatus(_ status: ItemStatus, for item: Item) async {
        do {
            try await closet.setStatus(status, for: item.id)
        } catch {
            toasts.show(.from(error, while: "update this piece"))
        }
    }

    private func saveFitNotes(for item: Item) async {
        var draft = ItemDraft(item: item)
        draft.fitNotes = fitNotes
        let updated = draft.applied(to: item)
        guard updated.fitNotes != item.fitNotes else { return }
        do {
            try await closet.update(updated)
            toasts.show("Fit note saved")
        } catch {
            toasts.show(.from(error, while: "save the fit note"))
        }
    }

    private func delete(_ item: Item) async {
        isDeleting = true
        defer { isDeleting = false }
        do {
            try await closet.delete(item)
            // The dialog promised its photos go too: that includes this device's copies.
            images.forget([item.imagePath, item.cutoutPath])
            dismiss()
            toasts.show("Deleted \(item.name)")
        } catch {
            toasts.show(.from(error, while: "delete this piece"))
        }
    }
}

#Preview(traits: .sampleCloset) {
    NavigationStack {
        ItemDetailView(itemID: UUID(uuidString: "0C0A7000-0000-4000-8000-000000000001")!)
    }
}
