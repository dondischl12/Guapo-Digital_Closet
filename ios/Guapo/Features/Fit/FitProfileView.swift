import GuapoCore
import SwiftUI

/// Height and plain-language body notes. Every outfit Guapo builds (v1)
/// reads these; v0 stores them and shows them with your pieces' fit notes.
struct FitProfileView: View {
    @Environment(AppModel.self) private var app
    @Environment(FitProfileStore.self) private var store
    @Environment(ToastCenter.self) private var toasts

    @State private var heightCm: Int?
    @State private var notes: [String] = []
    @State private var newNote = ""
    @State private var isSaving = false
    @State private var isConfirmingSignOut = false
    @State private var fitCheck: FitCheckModel?
    @FocusState private var isAddingNote: Bool

    static let suggestions = [
        "Long torso", "Short torso", "Long legs", "Short legs", "Broad shoulders", "Narrow shoulders",
        "Athletic thighs", "Slim build", "Prefer relaxed tops", "Prefer high-rise bottoms",
        "Sleeves often run short", "Avoid skinny fits", "Size down in knits",
    ]

    private var isDirty: Bool {
        heightCm != store.profile.heightCm || notes != store.profile.notes
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.xl) {
                    VStack(alignment: .leading, spacing: Spacing.xs) {
                        Kicker("Fit profile")
                        EditorialTitle(lead: "Fit, ", emphasis: "honestly")
                        Text("""
                        A few plain notes about your body and how you like things to fit. \
                        Guapo keeps them in mind when it builds looks.
                        """)
                        .font(Typography.body)
                        .foregroundStyle(Palette.taupe)
                        .fixedSize(horizontal: false, vertical: true)
                    }

                    if case let .failed(error) = store.phase {
                        HStack(alignment: .firstTextBaseline, spacing: Spacing.xs) {
                            AccentDot()
                            Text(error.message).font(Typography.small)
                        }
                    }

                    mirrorCheckCard
                    heightSection
                    notesSection

                    if isDirty {
                        Button {
                            Task { await save() }
                        } label: {
                            ProgressLabel(title: "Save fit profile", isWorking: isSaving)
                        }
                        .buttonStyle(.primaryCapsule)
                        .disabled(isSaving)
                        .transition(.opacity.combined(with: .move(edge: .bottom)))
                    }

                    accountSection
                }
                .padding(.horizontal, Spacing.gutter)
                .padding(.top, Spacing.s)
                .padding(.bottom, Spacing.l)
                .animation(.snappy(duration: 0.25), value: isDirty)
            }
            .scrollDismissesKeyboard(.interactively)
            .clearsTabBar()
            .background(Palette.ground)
            .toolbarVisibility(.hidden, for: .navigationBar)
            .refreshable { await store.refresh() }
            .onAppear(perform: syncFromStore)
            .onChange(of: store.profile) { old, _ in
                // Follow the server only if the form still showed the old profile
                // untouched: a refresh must never wipe edits you haven't saved.
                let untouched = heightCm == old.heightCm && notes == old.notes
                if !isSaving, untouched { syncFromStore() }
            }
        }
    }

    // MARK: Sections

    private var heightSection: some View {
        VStack(alignment: .leading, spacing: Spacing.s) {
            Kicker("Height")
            if let heightCm {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(heightCm) cm")
                            .font(Typography.numeral)
                            .monospacedDigit()
                            .contentTransition(.numericText(value: Double(heightCm)))
                        Text(Self.imperial(heightCm))
                            .font(Typography.small)
                            .foregroundStyle(Palette.taupe)
                    }
                    Spacer()
                    Stepper(
                        "Height",
                        value: Binding(get: { heightCm }, set: { self.heightCm = $0 }),
                        in: FitProfile.heightRange
                    )
                    .labelsHidden()
                    Button("Clear") { self.heightCm = nil }
                        .buttonStyle(.quiet)
                }
                .accessibilityElement(children: .combine)
            } else {
                Button("Add your height") { heightCm = 175 }
                    .buttonStyle(.outlineCapsule)
            }
            Hairline()
        }
    }

    private var notesSection: some View {
        VStack(alignment: .leading, spacing: Spacing.s) {
            Kicker("Body notes")
            ForEach(notes.indices, id: \.self) { index in
                HStack {
                    Text(notes[index])
                        .font(Typography.body)
                        .foregroundStyle(Palette.ink)
                    Spacer()
                    Button {
                        withAnimation { _ = notes.remove(at: index) }
                    } label: {
                        Image(systemName: "minus.circle")
                            .foregroundStyle(Palette.taupe)
                            .frame(width: Metrics.minTapTarget, height: Metrics.minTapTarget)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Remove \(notes[index])")
                }
                Hairline()
            }

            HStack {
                TextField("Add a note, like \"long arms\"", text: $newNote)
                    .font(Typography.body)
                    .focused($isAddingNote)
                    .submitLabel(.done)
                    .onSubmit(addNote)
                if !newNote.trimmingCharacters(in: .whitespaces).isEmpty {
                    Button("Add", action: addNote)
                        .buttonStyle(.quiet)
                }
            }
            .frame(minHeight: Metrics.minTapTarget)
            Hairline()

            let remaining = Self.suggestions.filter { suggestion in
                !notes.contains { $0.caseInsensitiveCompare(suggestion) == .orderedSame }
            }
            if !remaining.isEmpty, notes.count < FitProfile.maxNotes {
                FlowLayout {
                    ForEach(remaining, id: \.self) { suggestion in
                        ChoiceChip(title: suggestion, isSelected: false) {
                            withAnimation { notes.append(suggestion) }
                        }
                    }
                }
                .padding(.top, Spacing.xs)
            }
        }
    }

    private var mirrorCheckCard: some View {
        PaperCard(padding: Spacing.l) {
            VStack(alignment: .leading, spacing: Spacing.s) {
                EditorialTitle(lead: "Mirror ", emphasis: "check", size: 28)
                Text(Copy.mirrorCheckIntro)
                    .font(Typography.body)
                    .foregroundStyle(Palette.taupe)
                    .fixedSize(horizontal: false, vertical: true)
                Button {
                    fitCheck = FitCheckModel(app: app)
                } label: {
                    Label("Check a fit", systemImage: "camera.viewfinder")
                }
                .buttonStyle(.primaryCapsule)
                .padding(.top, Spacing.xs)
            }
        }
        .fullScreenCover(item: $fitCheck) { model in
            FitCheckFlow(model: model)
                .appEnvironment(app)
        }
    }

    private var accountSection: some View {
        VStack(alignment: .leading, spacing: Spacing.s) {
            Kicker("Account")
            if app.isDemo {
                Text("Demo mode: a sample closet, kept in memory. Add ios/Config/Secrets.xcconfig to use your own Supabase project.")
                    .font(Typography.small)
                    .foregroundStyle(Palette.taupe)
            } else {
                if let email = app.account?.email {
                    Text(email)
                        .font(Typography.body)
                        .foregroundStyle(Palette.ink)
                }
                Button("Sign out") { isConfirmingSignOut = true }
                    .buttonStyle(.quiet)
                    .confirmationDialog("Sign out of Guapo?", isPresented: $isConfirmingSignOut, titleVisibility: .visible) {
                        Button("Sign out", role: .destructive) { Task { await app.signOut() } }
                    } message: {
                        Text("Your closet stays safe in your account. This phone forgets the cached copy.")
                    }
            }
            Text("Guapo \(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")")
                .font(Typography.small)
                .foregroundStyle(Palette.taupe.opacity(0.7))
                .padding(.top, Spacing.s)
        }
    }

    // MARK: Actions

    private func syncFromStore() {
        heightCm = store.profile.heightCm
        notes = store.profile.notes
    }

    private func addNote() {
        let note = newNote.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !note.isEmpty, notes.count < FitProfile.maxNotes else { return }
        if !notes.contains(where: { $0.caseInsensitiveCompare(note) == .orderedSame }) {
            withAnimation { notes.append(note) }
        }
        newNote = ""
    }

    private func save() async {
        isSaving = true
        defer { isSaving = false }
        do {
            try await store.save(FitProfile(heightCm: heightCm, notes: notes, basePhotoPaths: store.profile.basePhotoPaths))
            syncFromStore()
            toasts.show("Fit profile saved")
        } catch {
            toasts.show(.from(error, while: "save your fit profile"))
        }
    }

    /// 180 → "5′11″"
    static func imperial(_ centimeters: Int) -> String {
        let totalInches = Int((Double(centimeters) / 2.54).rounded())
        return "\(totalInches / 12)′\(totalInches % 12)″"
    }
}

#Preview(traits: .sampleCloset) {
    FitProfileView()
}
