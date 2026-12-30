import GuapoCore
import SwiftUI

/// Swap one piece of the look on screen, with the rest held in place. The
/// best three come first, ranked by the same rubric the stylist's looks pass
/// through, each saying what it does better; everything else follows.
struct SwapSheet: View {
    let slot: OutfitSlot

    @Environment(TodayModel.self) private var today
    @Environment(\.dismiss) private var dismiss
    @State private var garment: UpperKind?
    @State private var lean: Lean = .any

    @State private var preview: Item?
    @State private var removing = false
    @State private var comparing = false

    enum Lean: String, CaseIterable, Identifiable {
        case any, dressier, comfier, bolder
        var id: Self { self }
        var title: String { rawValue.capitalized }
    }

    private let columns = [GridItem(.adaptive(minimum: 100), spacing: Spacing.s)]

    var body: some View {
        let current = today.pieces[slot]
        let available = today.allOptions(for: slot)
        let kinds = Set(available.compactMap(Layering.kind))
        let groups = UpperKind.allCases.filter(kinds.contains)
        let active = garment.flatMap { groups.count > 1 && kinds.contains($0) ? $0 : nil }
        let ranked = today.swapOptions(for: slot).filter { active == nil || Layering.kind($0.item) == active }
        let best = Array(ranked.prefix(3))
        let rankedIDs = Set(ranked.map(\.item.id))
        let others = ranked.dropFirst(best.count).map(\.item)
            + available.filter { !rankedIDs.contains($0.id) && (active == nil || Layering.kind($0) == active) }
        let rest = Self.filter(others, lean: lean, relativeTo: current)

        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.l) {
                GarmentFilters(groups: groups, selection: $garment)
                if ranked.isEmpty, others.isEmpty {
                    Text("Nothing else in your closet fits this spot right now.")
                        .font(Typography.body)
                        .foregroundStyle(Palette.taupe)
                        .padding(.vertical, Spacing.l)
                } else if !best.isEmpty {
                    VStack(alignment: .leading, spacing: Spacing.s) {
                        Kicker("Best swaps")
                        ForEach(Array(best.enumerated()), id: \.element.id) { index, option in
                            bestRow(option, rank: index + 1)
                        }
                    }
                }

                if !others.isEmpty {
                    VStack(alignment: .leading, spacing: Spacing.s) {
                        Kicker("Everything else")
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: Spacing.xs) {
                                ForEach(Lean.allCases) { option in
                                    ChoiceChip(title: option.title, isSelected: lean == option) { lean = option }
                                }
                            }
                        }
                        .scrollClipDisabled()
                        if rest.isEmpty {
                            Text("Nothing \(lean.rawValue) for this spot. Try another lean.")
                                .font(Typography.body)
                                .foregroundStyle(Palette.taupe)
                                .padding(.vertical, Spacing.m)
                        } else {
                            LazyVGrid(columns: columns, spacing: Spacing.s) {
                                ForEach(rest) { item in tile(item) }
                            }
                        }
                    }
                }

                if canRemove(current) {
                    Button("Leave out the \(slot.noun)") {
                        preview = nil
                        comparing = false
                        removing = true
                    }
                    .buttonStyle(.quiet)
                }
            }
            .padding(Spacing.gutter)
        }
        .safeAreaInset(edge: .top) {
            header(current: current)
                .padding(.horizontal, Spacing.gutter)
                .padding(.vertical, Spacing.s)
                .background(Palette.ground)
        }
        .animation(.snappy(duration: 0.25), value: lean)
    }

    private func canRemove(_ item: Item?) -> Bool {
        if slot == .layer, let top = today.pieces[.top], Layering.kind(top) == .base { return false }
        return item != nil && slot != .top && slot != .bottom && slot != .fullBody
    }

    private func header(current: Item?) -> some View {
        let pending = preview != nil || removing
        var pieces = today.pieces
        if pending, !comparing { pieces[slot] = preview }
        return HStack(spacing: Spacing.m) {
            FlatLayView(pieces: pieces)
                .frame(maxWidth: 202)
                .accessibilityLabel("Outfit preview")
            VStack(alignment: .leading, spacing: Spacing.s) {
                Kicker(pending ? (comparing ? "Original" : "Preview") : (current == nil ? "Add" : "Swap"))
                Text(pending && !comparing ? preview?.name ?? "Without " + slot.noun : current?.name ?? slot.noun.capitalized)
                    .font(Typography.bodyEmphasis)
                    .lineLimit(2)
                if pending {
                    Button(comparing ? "Show swap" : "Compare") { comparing.toggle() }
                        .buttonStyle(.quiet)
                    Button("Apply") {
                        today.swap(slot, to: preview)
                        dismiss()
                    }
                    .buttonStyle(.primaryCapsule)
                    .disabled(comparing || (preview != nil && !today.allOptions(for: slot).contains { $0.id == preview?.id }))
                } else {
                    Text("Tap a piece to preview the whole look.").font(Typography.small).foregroundStyle(Palette.taupe)
                }
                Button("Cancel") { dismiss() }.buttonStyle(.quiet)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }

    private func select(_ item: Item) {
        preview = item
        removing = false
        comparing = false
    }

    private func bestRow(_ option: SwapOption, rank: Int) -> some View {
        Button {
            select(option.item)
        } label: {
            HStack(spacing: Spacing.m) {
                GarmentImage(item: option.item)
                    .frame(width: 72, height: 72)
                    .padding(Spacing.xs)
                    .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Palette.paper))
                VStack(alignment: .leading, spacing: Spacing.xxs) {
                    Text(option.item.name)
                        .font(Typography.bodyEmphasis)
                        .foregroundStyle(Palette.ink)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    if !option.highlights.isEmpty {
                        Text(option.highlights.joined(separator: " · "))
                            .font(Typography.small)
                            .foregroundStyle(Palette.taupe)
                            .multilineTextAlignment(.leading)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: 0)
                Text(preview?.id == option.id ? "✓" : "\(rank)")
                    .font(Typography.numeral)
                    .foregroundStyle(Palette.outline)
                    .accessibilityHidden(true)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(preview?.id == option.item.id ? .isSelected : [])
        .accessibilityLabel(option.item.name)
        .accessibilityValue(option.highlights.joined(separator: ", "))
        .accessibilityHint("Number \(rank) of the best swaps")
    }

    private func tile(_ item: Item) -> some View {
        let idle = today.pool.idleDays(item)
        return Button {
            select(item)
        } label: {
            VStack(alignment: .leading, spacing: Spacing.xs) {
                GarmentImage(item: item)
                    .frame(height: 96)
                    .frame(maxWidth: .infinity)
                    .padding(Spacing.xs)
                    .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Palette.paper))
                    .overlay(alignment: .topTrailing) {
                        if idle >= Freshness.staleAfterDays {
                            AccentDot().padding(Spacing.xs)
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
        .accessibilityAddTraits(preview?.id == item.id ? .isSelected : [])
        .accessibilityLabel(item.name)
        .accessibilityValue(idle >= Freshness.staleAfterDays ? "Not worn in \(idle) days" : "")
    }

    /// Lean filters, relative to the piece being replaced.
    static func filter(_ items: [Item], lean: Lean, relativeTo current: Item?) -> [Item] {
        let baseline = current?.formality ?? 3
        return items.filter { item in
            switch lean {
            case .any:
                true
            case .dressier:
                (item.formality ?? 3) > baseline
            case .comfier:
                (item.formality ?? 3) < baseline || item.fit == .relaxed || item.fit == .oversized
            case .bolder:
                !(item.dominantColor?.isNeutral ?? true) || (item.pattern.map { $0 != .solid } ?? false)
            }
        }
    }
}

#Preview(traits: .sampleCloset) {
    Color.clear
        .sheet(isPresented: .constant(true)) {
            SwapSheet(slot: .top)
                .presentationDetents([.medium, .large])
        }
}
