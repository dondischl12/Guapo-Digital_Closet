import Foundation

/// Filter + search + sort for the Wardrobe grid. A plain value, so the screen
/// can bind controls to it and tests can run it without any UI.
public struct ClosetQuery: Hashable, Sendable {
    public enum Sort: String, CaseIterable, Sendable, Identifiable {
        case recentlyAdded
        case longestUnworn
        case mostWorn
        case name

        public var id: String { rawValue }

        public var label: String {
            switch self {
            case .recentlyAdded: "Recently added"
            case .longestUnworn: "Waiting longest"
            case .mostWorn: "Most worn"
            case .name: "Name"
            }
        }
    }

    /// nil means every category.
    public var category: GarmentCategory?
    /// nil means every status.
    public var status: ItemStatus?
    public var searchText: String
    public var sort: Sort

    public init(
        category: GarmentCategory? = nil,
        status: ItemStatus? = nil,
        searchText: String = "",
        sort: Sort = .recentlyAdded
    ) {
        self.category = category
        self.status = status
        self.searchText = searchText
        self.sort = sort
    }

    public var isFiltering: Bool {
        category != nil || status != nil || !searchText.trimmed.isEmpty
    }

    public func apply(
        to items: [Item],
        stats: [UUID: WearStats],
        today: CalendarDay,
        calendar: Calendar = .current
    ) -> [Item] {
        let tokens = Self.tokens(in: searchText)
        let filtered = items.filter { item in
            (category == nil || Layering.role(of: item).category == category)
                && (status == nil || item.status == status)
                && (tokens.isEmpty || Self.matches(item, tokens: tokens))
        }
        return sorted(filtered, stats: stats, today: today, calendar: calendar)
    }

    private func sorted(
        _ items: [Item],
        stats: [UUID: WearStats],
        today: CalendarDay,
        calendar: Calendar
    ) -> [Item] {
        /// Every comparator falls back to name then id, so the order is stable
        /// and the grid never reshuffles between renders.
        func tieBreak(_ a: Item, _ b: Item) -> Bool {
            let byName = a.name.localizedStandardCompare(b.name)
            return byName == .orderedSame ? a.id.uuidString < b.id.uuidString : byName == .orderedAscending
        }

        switch sort {
        case .recentlyAdded:
            return items.sorted { $0.createdAt == $1.createdAt ? tieBreak($0, $1) : $0.createdAt > $1.createdAt }
        case .name:
            return items.sorted(by: tieBreak)
        case .mostWorn:
            return items.sorted {
                let a = stats[$0.id]?.wearCount ?? 0
                let b = stats[$1.id]?.wearCount ?? 0
                return a == b ? tieBreak($0, $1) : a > b
            }
        case .longestUnworn:
            let idle = Dictionary(uniqueKeysWithValues: items.map {
                ($0.id, Freshness.idleDays(for: $0, stats: stats[$0.id], today: today, calendar: calendar))
            })
            return items.sorted {
                let a = idle[$0.id] ?? 0
                let b = idle[$1.id] ?? 0
                return a == b ? tieBreak($0, $1) : a > b
            }
        }
    }

    // MARK: Search

    static func tokens(in text: String) -> [String] {
        fold(text)
            .split(whereSeparator: { $0.isWhitespace || $0 == "," })
            .map(String.init)
    }

    /// Every token must appear in at least one field (AND across tokens).
    static func matches(_ item: Item, tokens: [String]) -> Bool {
        let haystack = searchableText(for: item)
        return tokens.allSatisfy { haystack.contains($0) }
    }

    static func searchableText(for item: Item) -> String {
        var parts: [String] = [item.name, item.category.label, item.category.pluralLabel]
        parts += [item.subcategory, item.fabric, item.brand, item.pattern?.label, item.fit?.label].compactMap(\.self)
        parts += item.colors.map(\.label)
        parts += item.vibes.map(\.label)
        parts += item.seasons.map(\.label)
        parts.append(item.status.label)
        return fold(parts.joined(separator: " "))
    }

    private static func fold(_ text: String) -> String {
        text.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
    }
}
