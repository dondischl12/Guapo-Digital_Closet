import GuapoCore
import SwiftUI

/// Swap one piece of the look on screen, with the rest held in place. The
/// best three come first, ranked by the same rubric the stylist's looks pass
/// through, each saying what it does better; everything else follows.
struct SwapSheet: View {
    let slot: OutfitSlot

    @Environment(TodayModel.self) private var today
    @Environment(\.dismiss) private var dismiss
    @State private var lean: Lean = .any

    enum Lean: String, CaseIterable, Identifiable {
        case any, dressier, comfier, bolder
        var id: Self { self }
        var title: String { rawValue.capitalized }
    }

    private let columns = [GridItem(.adaptive(minimum: 100), spacing: Spacing.s)]

    var body: some View {
        let current = today.pieces[slot]
        let ranked = today.swapOptions(for: slot)
        let best = Array(ranked.prefix(3))
        let rankedIDs = Set(ranked.map(\.item.id))
        let others = ranked.dropFirst(best.count).map(\.item)
            + today.allOptions(for: slot).filter { !rankedIDs.contains($0.id) }
        let rest = Self.filter(others, lean: lean, relativeTo: current)

        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.l) {
                header(current: current)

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

                if current != nil, slot != .top, slot != .bottom, slot != .fullBody {
                    Button("Leave out the \(slot.noun)") {
                        today.swap(slot, to: nil)
                        dismiss()
                    }
                    .buttonStyle(.quiet)
                }
            }
            .padding(Spacing.gutter)
        }
        .animation(.snappy(duration: 0.25), value: lean)
    }

    private func header(current: Item?) -> some View {
        HStack(alignment: .top, spacing: Spacing.m) {
            VStack(alignment: .leading, spacing: Spacing.xs) {
                Kicker(current == nil ? "Add" : "Swap")
                EditorialTitle(lead: current == nil ? "Add " : "Swap the ", emphasis: slot.noun, size: 32)
                if let current {
                    Text("Now: \(current.name)")
                        .font(Typography.small)
                        .foregroundStyle(Palette.taupe)
                        .lineLimit(2)
                }
            }
            Spacer(minLength: 0)
            FlatLayView(pieces: today.pieces, highlightedSlot: slot)
                .frame(width: 112)
                .accessibilityHidden(true)
        }
    }

    private func bestRow(_ option: SwapOption, rank: Int) -> some View {
        Button {
            today.swap(slot, to: option.item)
            dismiss()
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
                Text("\(rank)")
                    .font(Typography.numeral)
                    .foregroundStyle(Palette.outline)
                    .accessibilityHidden(true)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(option.item.name)
        .accessibilityValue(option.highlights.joined(separator: ", "))
        .accessibilityHint("Number \(rank) of the best swaps")
    }

    private func tile(_ item: Item) -> some View {
        let idle = today.pool.idleDays(item)
        return Button {
            today.swap(slot, to: item)
            dismiss()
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
