import SwiftUI

/// Wraps children onto new lines like text: tag chips, color swatches.
///
/// Swift note: the `Layout` protocol is SwiftUI's hook for custom layout.
/// `sizeThatFits` measures, `placeSubviews` positions; that's all it takes.
struct FlowLayout: Layout {
    var spacing: CGFloat = Spacing.xs
    var lineSpacing: CGFloat = Spacing.xs

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let rows = arrange(subviews: subviews, width: proposal.width ?? .infinity)
        let height = rows.map(\.height).reduce(0, +) + lineSpacing * CGFloat(max(rows.count - 1, 0))
        let width = rows.map(\.width).max() ?? 0
        return CGSize(width: proposal.width ?? width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        var y = bounds.minY
        for row in arrange(subviews: subviews, width: bounds.width) {
            var x = bounds.minX
            for index in row.indices {
                let size = subviews[index].sizeThatFits(.unspecified)
                subviews[index].place(at: CGPoint(x: x, y: y + (row.height - size.height) / 2), proposal: .unspecified)
                x += size.width + spacing
            }
            y += row.height + lineSpacing
        }
    }

    private struct Row {
        var indices: [Int] = []
        var width: CGFloat = 0
        var height: CGFloat = 0
    }

    private func arrange(subviews: Subviews, width: CGFloat) -> [Row] {
        var rows: [Row] = [Row()]
        for index in subviews.indices {
            let size = subviews[index].sizeThatFits(.unspecified)
            let extra = rows[rows.count - 1].indices.isEmpty ? size.width : size.width + spacing
            if rows[rows.count - 1].width + extra > width, !rows[rows.count - 1].indices.isEmpty {
                rows.append(Row())
            }
            let last = rows.count - 1
            rows[last].width += rows[last].indices.isEmpty ? size.width : size.width + spacing
            rows[last].height = max(rows[last].height, size.height)
            rows[last].indices.append(index)
        }
        return rows.filter { !$0.indices.isEmpty }
    }
}

/// Text tabs with an ink underline under the active one (Wardrobe categories).
struct UnderlineTabs<Value: Hashable>: View {
    let options: [(value: Value, title: String)]
    @Binding var selection: Value
    @Namespace private var underline

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.l) {
                ForEach(options, id: \.value) { option in
                    let isSelected = option.value == selection
                    Button {
                        withAnimation(.snappy(duration: 0.25)) { selection = option.value }
                    } label: {
                        VStack(spacing: Spacing.xs) {
                            Text(option.title)
                                .font(Typography.body)
                                .foregroundStyle(isSelected ? Palette.ink : Palette.taupe)
                            ZStack {
                                Rectangle().fill(.clear).frame(height: 1.5)
                                if isSelected {
                                    Rectangle()
                                        .fill(Palette.ink)
                                        .frame(height: 1.5)
                                        .matchedGeometryEffect(id: "underline", in: underline)
                                }
                            }
                        }
                        .fixedSize()
                        .frame(minHeight: Metrics.minTapTarget)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(isSelected ? [.isSelected, .isButton] : .isButton)
                }
            }
            .padding(.horizontal, Spacing.gutter)
        }
        .scrollClipDisabled()
    }
}

/// A big serif number over a small label ("14 / worn this month").
/// At accessibility text sizes the label sits beside the number instead,
/// where it has room to wrap.
struct StatBlock: View {
    let value: Int
    let label: String

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: Spacing.s))
            : AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
        layout {
            Text(value, format: .number)
                .font(Typography.numeral)
                .foregroundStyle(Palette.ink)
                .contentTransition(.numericText(value: Double(value)))
            Text(label)
                .font(Typography.small)
                .foregroundStyle(Palette.taupe)
                .lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)
                .minimumScaleFactor(0.85)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

#Preview("Layouts") {
    @Previewable @State var tab = "All"
    VStack(alignment: .leading, spacing: Spacing.l) {
        UnderlineTabs(options: ["All", "Outerwear", "Tops", "Bottoms", "Shoes"].map { ($0, $0) }, selection: $tab)
        FlowLayout {
            ForEach(["Minimal", "Classic", "Old money", "Tailored", "Smart casual", "Workwear"], id: \.self) {
                ChoiceChip(title: $0, isSelected: $0 == "Classic") {}
            }
        }
        .padding(.horizontal, Spacing.gutter)
        HStack {
            StatBlock(value: 14, label: "worn this month")
            Hairline(vertical: true).frame(height: 40)
            StatBlock(value: 34, label: "waiting their turn")
        }
        .padding(.horizontal, Spacing.gutter)
    }
    .background(Palette.ground)
}

extension View {
    /// Lets a tab's last control scroll clear of the floating tab bar. Goes on
    /// the tab's own ScrollView: an inset added outside the tab's
    /// NavigationStack doesn't reach the scroll view inside it.
    func clearsTabBar() -> some View {
        safeAreaPadding(.bottom, Metrics.tabBarClearance)
    }
}
