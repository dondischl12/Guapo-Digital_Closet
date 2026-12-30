import GuapoCore
import SwiftUI

/// Your whole closet: what you own, what you wear, and what's been waiting.
struct WardrobeView: View {
    @Environment(AppModel.self) private var app
    @Environment(ClosetStore.self) private var closet

    @State private var query = ClosetQuery()
    @State private var garment: UpperKind?
    @State private var path: [UUID] = []
    @FocusState private var isSearching: Bool
    @Environment(\.dynamicTypeSize) private var typeSize

    /// Two across; one when accessibility text sizes would cut names short.
    private var columns: [GridItem] {
        let count = typeSize.isAccessibilitySize ? 1 : 2
        return Array(repeating: GridItem(.flexible(), spacing: Spacing.s), count: count)
    }

    var body: some View {
        let day = CalendarDay.today()
        let selected = activeKind
        let visible = query.apply(to: closet.items, stats: closet.stats, today: day).filter {
            selected == nil || Layering.kind($0) == selected
        }

        NavigationStack(path: $path) {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.l) {
                    header(day: day)
                        .padding(.horizontal, Spacing.gutter)
                    if !closet.items.isEmpty {
                        controls
                    }
                    grid(visible, day: day)
                        .padding(.horizontal, Spacing.gutter)
                }
                .padding(.top, Spacing.s)
                .padding(.bottom, Spacing.l)
            }
            .scrollDismissesKeyboard(.immediately)
            .clearsTabBar()
            .background(Palette.ground)
            .toolbarVisibility(.hidden, for: .navigationBar)
            .refreshable { await app.refresh() }
            .navigationDestination(for: UUID.self) { id in
                ItemDetailView(itemID: id)
            }
        }
    }

    // MARK: Sections

    private func header(day: CalendarDay) -> some View {
        let summary = closet.summary(today: day)
        return VStack(alignment: .leading, spacing: Spacing.l) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: Spacing.xs) {
                    Kicker("\(summary.pieceCount) \(summary.pieceCount == 1 ? "piece" : "pieces")")
                    EditorialTitle(lead: "Your ", emphasis: "wardrobe")
                }
                Spacer()
                Button {
                    app.isAddingItem = true
                } label: {
                    Image(systemName: "plus")
                        .font(.system(size: 19, weight: .medium))
                }
                .buttonStyle(.ghostCircle(diameter: 48, filled: true))
                .accessibilityLabel("Add a piece")
            }

            if summary.pieceCount > 0 {
                // Three columns until the text is too large to share a row.
                let stacked = typeSize.isAccessibilitySize
                let layout = stacked
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s))
                    : AnyLayout(HStackLayout(alignment: .top, spacing: Spacing.m))
                layout {
                    StatBlock(value: summary.wornThisMonth, label: "worn this month")
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Hairline(vertical: !stacked)
                    StatBlock(value: summary.waitingTheirTurn, label: "waiting their turn")
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Hairline(vertical: !stacked)
                    StatBlock(value: summary.inTheWash, label: "in the wash")
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .fixedSize(horizontal: false, vertical: true)
            }

            if case let .failed(error) = closet.phase, !closet.items.isEmpty {
                HStack(spacing: Spacing.xs) {
                    AccentDot()
                    Text("Showing your saved closet. \(error.message)")
                        .font(Typography.small)
                        .foregroundStyle(Palette.taupe)
                }
            }
        }
    }

    private var controls: some View {
        VStack(alignment: .leading, spacing: Spacing.s) {
            HStack(spacing: Spacing.s) {
                HStack(spacing: Spacing.xs) {
                    Image(systemName: "magnifyingglass")
                        .font(Typography.body)
                        .foregroundStyle(Palette.taupe)
                        .accessibilityHidden(true)
                    TextField("Search name, color, brand", text: $query.searchText)
                        .font(Typography.body)
                        .focused($isSearching)
                        .submitLabel(.search)
                        .autocorrectionDisabled()
                    if !query.searchText.isEmpty {
                        Button {
                            query.searchText = ""
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .font(Typography.body)
                                .foregroundStyle(Palette.taupe)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Clear search")
                    }
                }
                .padding(.horizontal, Spacing.m)
                .frame(minHeight: Metrics.minTapTarget)
                .background(Capsule().fill(Palette.paper))
                .overlay(Capsule().strokeBorder(Palette.hairline, lineWidth: 1))

                Menu {
                    Picker("Sort", selection: $query.sort) {
                        ForEach(ClosetQuery.Sort.allCases) { sort in
                            Text(sort.label).tag(sort)
                        }
                    }
                    Picker("Show", selection: $query.status) {
                        Text("Everything").tag(ItemStatus?.none)
                        ForEach(ItemStatus.allCases) { status in
                            Text(status.label).tag(Optional(status))
                        }
                    }
                } label: {
                    Image(systemName: "line.3.horizontal.decrease")
                        .font(.system(size: 17, weight: .medium))
                        .foregroundStyle(query.status == nil && query.sort == .recentlyAdded ? Palette.ink : Palette.paper)
                        .frame(width: Metrics.minTapTarget, height: Metrics.minTapTarget)
                        .background(
                            Circle().fill(query.status == nil && query.sort == .recentlyAdded ? Palette.paper : Palette.ink)
                        )
                        .overlay(Circle().strokeBorder(Palette.hairline, lineWidth: 1))
                }
                .accessibilityLabel("Sort and filter")
            }
            .padding(.horizontal, Spacing.gutter)

            UnderlineTabs(options: categoryOptions, selection: $query.category)
                .onChange(of: query.category) { garment = nil }
            GarmentFilters(groups: groups, selection: $garment)
                .padding(.horizontal, Spacing.gutter)
        }
    }

    private var groups: [UpperKind] {
        guard let category = query.category else { return [] }
        let kinds = Set(closet.items.compactMap(Layering.kind))
        return UpperKind.allCases.filter { $0.slot.category == category && kinds.contains($0) }
    }

    private var activeKind: UpperKind? {
        guard let garment, groups.count > 1, groups.contains(garment) else { return nil }
        return garment
    }

    private var categoryOptions: [(value: GarmentCategory?, title: String)] {
        let present = Set(closet.items.map { Layering.role(of: $0).category })
        return [(nil, "All")] + GarmentCategory.allCases
            .filter(present.contains)
            .map { (Optional($0), $0.pluralLabel) }
    }

    @ViewBuilder
    private func grid(_ items: [Item], day: CalendarDay) -> some View {
        if closet.items.isEmpty {
            switch closet.phase {
            case .idle, .loading:
                ProgressView()
                    .tint(Palette.taupe)
                    .frame(maxWidth: .infinity, minHeight: 240)
            case let .failed(error):
                VStack(alignment: .leading, spacing: Spacing.m) {
                    Text(error.message).font(Typography.body)
                    Button("Try again") { Task { await closet.refresh() } }
                        .buttonStyle(.outlineCapsule)
                }
            case .loaded:
                emptyCloset
            }
        } else if items.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s) {
                Text("Nothing matches.")
                    .font(Typography.title(24))
                Button("Clear filters") {
                    withAnimation { query = ClosetQuery(sort: query.sort) }
                }
                .buttonStyle(.quiet)
            }
            .padding(.top, Spacing.l)
        } else {
            LazyVGrid(columns: columns, spacing: Spacing.s) {
                ForEach(items) { item in
                    NavigationLink(value: item.id) {
                        ItemCard(item: item, stats: closet.stats(for: item.id), today: day)
                    }
                    .buttonStyle(.plain)
                }
            }
            .animation(.snappy(duration: 0.3), value: items.map(\.id))
        }
    }

    private var emptyCloset: some View {
        VStack(alignment: .leading, spacing: Spacing.l) {
            Text("Nothing here yet. Start with what you wear most: photograph it flat or on a hanger, in good light.")
                .font(Typography.body)
                .foregroundStyle(Palette.taupe)
            Button("Photograph your first piece") { app.isAddingItem = true }
                .buttonStyle(.primaryCapsule)
        }
        .padding(.top, Spacing.l)
    }
}

#Preview(traits: .sampleCloset) {
    WardrobeView()
}
