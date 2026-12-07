import GuapoCore
import SwiftUI

/// Swap one piece of Today's look, with the rest held in place.
struct SwapSheet: View {
    let slot: OutfitSlot

    @Environment(TodayModel.self) private var today
    @Environment(ClosetStore.self) private var closet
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
        let options = Self.filter(today.builder.swapOptions(for: slot, in: today.look), lean: lean, relativeTo: current)

        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.l) {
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

                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: Spacing.xs) {
                        ForEach(Lean.allCases) { option in
                            ChoiceChip(title: option.title, isSelected: lean == option) { lean = option }
                        }
                    }
                }
                .scrollClipDisabled()

                if options.isEmpty {
                    Text(
                        lean == .any
                            ? "Nothing else in your closet fits this spot right now."
                            : "Nothing \(lean.rawValue) for this spot. Try another lean."
                    )
                    .font(Typography.body)
                    .foregroundStyle(Palette.taupe)
                    .padding(.vertical, Spacing.l)
                } else {
                    LazyVGrid(columns: columns, spacing: Spacing.s) {
                        ForEach(options) { item in
                            option(item)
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

    private func option(_ item: Item) -> some View {
        let idle = today.builder.idleDays(item)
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
