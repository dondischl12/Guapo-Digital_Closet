import GuapoCore
import SwiftUI

/// Every editable fact about a piece, prefilled by the tagger (Add Item) or
/// from the saved item (Edit). Validation lives in `ItemDraft` (GuapoCore).
struct TagEditor: View {
    @Binding var draft: ItemDraft
    var showsFitNotes = true
    /// Shows validation messages; set after the first save attempt.
    var showsIssues = false

    private enum Field: Hashable { case name, subcategory, fabric, brand, fitNotes }
    @FocusState private var focus: Field?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.xl) {
            section("Name") {
                TextField("Brown quarter-zip", text: $draft.name)
                    .font(Typography.title(26))
                    .textInputAutocapitalization(.sentences)
                    .submitLabel(.done)
                    .focused($focus, equals: .name)
                Hairline()
            }

            DisclosureGroup(isExpanded: $changingType) {
                typePicker.padding(.top, Spacing.m)
            } label: {
                VStack(alignment: .leading, spacing: Spacing.xs) {
                    Kicker("Garment · Change")
                    Text(draft.subcategory.isEmpty ? draft.category.label : draft.subcategory.capitalized)
                        .font(Typography.bodyEmphasis)
                    if let kind { Text(kind.use).font(Typography.small).foregroundStyle(Palette.taupe) }
                }
            }
            .tint(Palette.ink)
            .onAppear { if draft.subcategory.isEmpty { changingType = true } }
            if draft.category == .shoes {
                section("The photo shows", note: "One shoe is drawn as a pair in your looks.") {
                    HStack(spacing: Spacing.xs) {
                        ChoiceChip(title: "A pair", isSelected: !draft.singleShoe) { draft.singleShoe = false }
                        ChoiceChip(title: "One shoe", isSelected: draft.singleShoe) { draft.singleShoe = true }
                    }
                }
            }

            section("Warmth", note: draft.warmth.map(Warmth.label)) {
                FlowLayout {
                    ForEach(Array(Warmth.range), id: \.self) { level in
                        ChoiceChip(title: Warmth.label(level), isSelected: draft.warmth == level) {
                            draft.warmth = draft.warmth == level ? nil : level
                        }
                    }
                }
            }
            section("Colors", note: "Up to \(ItemDraft.maxColors). Pick the main color first.") {
                FlowLayout(spacing: Spacing.xxs, lineSpacing: Spacing.xxs) {
                    ForEach(GarmentColor.allCases, id: \.self) { color in
                        colorButton(color)
                    }
                }
                if !draft.colors.isEmpty {
                    Text(draft.colors.map(\.label).joined(separator: " · "))
                        .font(Typography.small)
                        .foregroundStyle(Palette.taupe)
                }
            }

            DisclosureGroup("Fit, fabric & other details") {
                details.padding(.top, Spacing.l)
            }
            .font(Typography.bodyEmphasis).tint(Palette.ink)
            if showsIssues, !draft.issues.isEmpty {
                VStack(alignment: .leading, spacing: Spacing.xs) {
                    ForEach(draft.issues, id: \.self) { issue in
                        HStack(alignment: .firstTextBaseline, spacing: Spacing.xs) {
                            AccentDot()
                            Text(issue.message).font(Typography.small)
                        }
                    }
                }
                .foregroundStyle(Palette.ink)
                .accessibilityElement(children: .combine)
            }
        }
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button("Done") { focus = nil }
            }
        }
    }

    @State private var changingType = false

    private var kind: UpperKind? {
        UpperKind.infer(draft.category, type: draft.subcategory, name: draft.name)
    }

    private var suggestions: [String] { kind?.types ?? draft.category.suggestedSubcategories }

    private func choose(_ type: String) {
        guard type != draft.subcategory else { return }
        if draft.subcategory == draft.fabric + " jacket", ["denim", "leather", "suede"].contains(draft.fabric) { draft.fabric = "" }
        draft.subcategory = type
        if let kind {
            draft.category = kind.slot.category
            draft.warmth = kind.defaultWarmth
            if type == "suede jacket" { draft.fabric = "suede" }
            if type == "leather jacket" { draft.fabric = "leather" }
            if type == "denim jacket" { draft.fabric = "denim" }
            if type == "rain shell" || type == "windbreaker" { draft.warmth = 2 }
            if type == "parka" || type == "puffer" { draft.warmth = 5 }
        }
    }

    private var typePicker: some View {
        VStack(alignment: .leading, spacing: Spacing.l) {
            FlowLayout {
                ForEach(UpperKind.allCases) { group in
                    ChoiceChip(title: group.title, isSelected: kind == group) {
                        guard kind != group || draft.subcategory.isEmpty else { return }
                        draft.category = group.slot.category
                        draft.singleShoe = false
                        choose(group.types[0])
                    }
                }
                ForEach(GarmentCategory.allCases.filter { $0 != .top && $0 != .outerwear }) { category in
                    ChoiceChip(title: category.label, isSelected: draft.category == category) {
                        guard draft.category != category else { return }
                        draft.category = category
                        draft.subcategory = ""
                        draft.singleShoe = false
                        draft.warmth = nil
                    }
                }
            }
            section("Type") {
                TextField(suggestions.first ?? "type", text: $draft.subcategory)
                    .font(Typography.body)
                    .textInputAutocapitalization(.never)
                    .focused($focus, equals: .subcategory)
                Hairline()
                ScrollViewReader { proxy in
                    ScrollView(.horizontal) {
                        HStack(spacing: Spacing.xs) {
                            ForEach(suggestions, id: \.self) { suggestion in
                                ChoiceChip(title: suggestion, isSelected: draft.subcategory.lowercased() == suggestion) {
                                    choose(suggestion)
                                }
                                .id(suggestion)
                            }
                        }
                    }
                    .scrollIndicators(.hidden)
                    .scrollClipDisabled()
                    .onAppear { proxy.scrollTo(draft.subcategory.lowercased(), anchor: .center) }
                    .onChange(of: suggestions) {
                        proxy.scrollTo(suggestions.first, anchor: .leading)
                    }
                }
            }
        }
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: Spacing.xl) {
            section("Pattern") {
                FlowLayout {
                    ForEach(GarmentPattern.allCases) { pattern in
                        ChoiceChip(title: pattern.label, isSelected: draft.pattern == pattern) {
                            draft.pattern = draft.pattern == pattern ? nil : pattern
                        }
                    }
                }
            }

            section("Fit") {
                FlowLayout {
                    ForEach(GarmentFit.allCases) { fit in
                        ChoiceChip(title: fit.label, isSelected: draft.fit == fit) {
                            draft.fit = draft.fit == fit ? nil : fit
                        }
                    }
                }
            }

            section("Formality", note: draft.formality.map(Formality.label)) {
                scale(value: $draft.formality, range: Formality.range, label: "Formality")
            }

            section("Seasons") {
                // Wraps at large text sizes instead of truncating "Summ…".
                FlowLayout {
                    ForEach(Season.allCases) { season in
                        ChoiceChip(title: season.label, isSelected: draft.seasons.contains(season)) {
                            draft.toggle(season)
                        }
                    }
                }
            }

            section("Vibe", note: "Up to \(ItemDraft.maxVibes).") {
                FlowLayout {
                    ForEach(Vibe.allCases) { vibe in
                        let isSelected = draft.vibes.contains(vibe)
                        ChoiceChip(title: vibe.label, isSelected: isSelected) { draft.toggle(vibe) }
                            .disabled(!isSelected && draft.vibes.count >= ItemDraft.maxVibes)
                            .opacity(!isSelected && draft.vibes.count >= ItemDraft.maxVibes ? 0.45 : 1)
                    }
                }
            }

            HStack(alignment: .top, spacing: Spacing.l) {
                section("Fabric") {
                    TextField("cotton", text: $draft.fabric)
                        .font(Typography.body)
                        .textInputAutocapitalization(.never)
                        .focused($focus, equals: .fabric)
                        .frame(minHeight: Self.pairedFieldHeight, alignment: .leading)
                    Hairline()
                }
                section("Brand") {
                    TextField("Optional", text: $draft.brand)
                        .font(Typography.body)
                        .focused($focus, equals: .brand)
                        .frame(minHeight: Self.pairedFieldHeight, alignment: .leading)
                    Hairline()
                }
            }

            if showsFitNotes {
                section("Fit notes", note: "How it fits you, in your words.") {
                    TextField("Hem sits high on me; best with high-rise bottoms.", text: $draft.fitNotes, axis: .vertical)
                        .font(Typography.body)
                        .lineLimit(2...6)
                        .focused($focus, equals: .fitNotes)
                    Hairline()
                }
            }
        }
    }

    // MARK: Pieces

    /// Side-by-side fields share a height so their hairlines line up, whether
    /// each shows text or its placeholder.
    private static let pairedFieldHeight: CGFloat = 26

    private func section(
        _ title: String,
        note: String? = nil,
        @ViewBuilder content: () -> some View
    ) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s) {
            HStack(alignment: .firstTextBaseline) {
                Kicker(title)
                Spacer(minLength: Spacing.s)
                if let note {
                    Text(note)
                        .font(Typography.small)
                        .foregroundStyle(Palette.taupe)
                        .multilineTextAlignment(.trailing)
                }
            }
            content()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func colorButton(_ color: GarmentColor) -> some View {
        let position = draft.colors.firstIndex(of: color)
        let isFull = draft.colors.count >= ItemDraft.maxColors
        return Button {
            draft.toggle(color)
        } label: {
            ColorSwatch(color: color, size: 30, isSelected: position != nil)
                .overlay(alignment: .topTrailing) {
                    if let position {
                        Text("\(position + 1)")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(Palette.paper)
                            .frame(width: 16, height: 16)
                            .background(Circle().fill(Palette.ink))
                            .offset(x: 2, y: -2)
                    }
                }
                .frame(minWidth: Metrics.minTapTarget, minHeight: Metrics.minTapTarget)
        }
        .buttonStyle(.plain)
        .opacity(position == nil && isFull ? 0.35 : 1)
        .accessibilityLabel(color.label)
        .accessibilityValue(position.map { $0 == 0 ? "Main color" : "Color \($0 + 1)" } ?? "")
        .accessibilityAddTraits(position != nil ? .isSelected : [])
    }

    private func scale(value: Binding<Int?>, range: ClosedRange<Int>, label: String) -> some View {
        HStack(spacing: Spacing.xs) {
            ForEach(Array(range), id: \.self) { step in
                let isSelected = value.wrappedValue == step
                Button {
                    value.wrappedValue = isSelected ? nil : step
                } label: {
                    Text("\(step)")
                        .font(Typography.bodyEmphasis)
                        .monospacedDigit()
                        .frame(maxWidth: .infinity, minHeight: Metrics.minTapTarget)
                        .foregroundStyle(isSelected ? Palette.paper : Palette.ink)
                        .background {
                            if isSelected {
                                Capsule().fill(Palette.ink)
                            } else {
                                Capsule().strokeBorder(Palette.outline, lineWidth: 1)
                            }
                        }
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(label) \(step)")
                .accessibilityAddTraits(isSelected ? .isSelected : [])
            }
        }
        .animation(.snappy(duration: 0.2), value: value.wrappedValue)
    }
}

/// Edit an existing piece in a sheet.
struct EditItemSheet: View {
    let item: Item

    @Environment(ClosetStore.self) private var closet
    @Environment(\.dismiss) private var dismiss
    @State private var draft: ItemDraft
    @State private var isSaving = false
    @State private var triedToSave = false
    /// Shown in the sheet itself: the app's toasts sit underneath it.
    @State private var problem: String?

    init(item: Item) {
        self.item = item
        _draft = State(initialValue: ItemDraft(item: item))
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                TagEditor(draft: $draft, showsIssues: triedToSave)
                    .padding(Spacing.gutter)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Palette.ground)
            .safeAreaInset(edge: .bottom) {
                if let problem {
                    HStack(alignment: .firstTextBaseline, spacing: Spacing.xs) {
                        AccentDot()
                        Text(problem)
                            .font(Typography.small)
                            .foregroundStyle(Palette.ink)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(Spacing.m)
                    .background(Palette.paper, in: RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
                    .paperShadow()
                    .padding(.horizontal, Spacing.gutter)
                    .padding(.bottom, Spacing.s)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
            .animation(.snappy, value: problem)
            .navigationTitle("Edit details")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { Task { await save() } }
                        .disabled(isSaving || draft == ItemDraft(item: item))
                }
            }
            .interactiveDismissDisabled(draft != ItemDraft(item: item))
        }
    }

    private func save() async {
        triedToSave = true
        guard draft.isValid else { return }
        isSaving = true
        problem = nil
        defer { isSaving = false }
        do {
            try await closet.update(draft.applied(to: item))
            dismiss()
        } catch {
            let message = UserFacingError.from(error, while: "save your changes").message
            problem = message
            AccessibilityNotification.Announcement(message).post()
        }
    }
}

#Preview("Tag editor") {
    @Previewable @State var draft = ItemDraft(
        name: "Brown quarter-zip", category: .top, subcategory: "quarter-zip",
        colors: [.brown], pattern: .solid, formality: 3, seasons: [.fall, .winter], warmth: 3, fit: .regular,
        vibes: [.classic, .oldMoney], fabric: "wool blend"
    )
    ScrollView {
        TagEditor(draft: $draft, showsIssues: true)
            .padding(Spacing.gutter)
    }
    .background(Palette.ground)
}

struct GarmentFilters: View {
    let groups: [UpperKind]
    @Binding var selection: UpperKind?

    var body: some View {
        if groups.count > 1 {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Spacing.xs) {
                    ChoiceChip(title: "All types", isSelected: selection == nil) { selection = nil }
                    ForEach(groups) { kind in
                        ChoiceChip(title: kind.title, isSelected: selection == kind) {
                            selection = selection == kind ? nil : kind
                        }
                    }
                }
            }
            .scrollClipDisabled()
        }
    }
}
