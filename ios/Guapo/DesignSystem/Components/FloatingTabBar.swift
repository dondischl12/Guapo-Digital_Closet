import SwiftUI

enum AppTab: String, CaseIterable, Identifiable, Hashable {
    case today, wardrobe, fit, tryOn

    var id: String { rawValue }

    var title: String {
        switch self {
        case .today: "Today"
        case .wardrobe: "Wardrobe"
        case .fit: "Fit"
        case .tryOn: "Try-on"
        }
    }

    var symbol: String {
        switch self {
        case .today: "sun.max"
        case .wardrobe: "hanger"
        case .fit: "figure.stand"
        case .tryOn: "sparkles"
        }
    }
}

/// Floating Liquid Glass capsule. The active tab is an ink pill that expands
/// to show its label; the pill slides between tabs.
struct FloatingTabBar: View {
    @Binding var selection: AppTab
    @Namespace private var pill

    var body: some View {
        HStack(spacing: 0) {
            ForEach(AppTab.allCases) { tab in
                tabButton(tab)
            }
        }
        .padding(6)
        .glassEffect(.regular.tint(Palette.paper.opacity(0.55)).interactive(), in: .capsule)
        .paperShadow()
        .sensoryFeedback(.selection, trigger: selection)
        // The bar has a fixed height and four tabs across the screen; past this
        // size the label can't fit, so larger sizes get the Large Content Viewer
        // (press and hold a tab) instead.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }

    private func tabButton(_ tab: AppTab) -> some View {
        let isActive = tab == selection
        return Button {
            withAnimation(.spring(duration: 0.38, bounce: 0.18)) { selection = tab }
        } label: {
            HStack(spacing: Spacing.xs) {
                Image(systemName: tab.symbol)
                    .font(.system(size: 17, weight: .regular))
                if isActive {
                    Text(tab.title)
                        .font(Typography.bodyEmphasis)
                        .fixedSize()
                        .transition(.opacity.combined(with: .scale(scale: 0.9, anchor: .leading)))
                }
            }
            .foregroundStyle(isActive ? Palette.paper : Palette.ink)
            .padding(.horizontal, isActive ? Spacing.l - 4 : Spacing.m)
            .frame(maxWidth: isActive ? nil : .infinity)
            .frame(height: 52)
            .background {
                if isActive {
                    Capsule()
                        .fill(Palette.ink)
                        .matchedGeometryEffect(id: "pill", in: pill)
                }
            }
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityShowsLargeContentViewer {
            Label(tab.title, systemImage: tab.symbol)
        }
        .accessibilityLabel(tab.title)
        .accessibilityAddTraits(isActive ? [.isSelected, .isButton] : .isButton)
    }
}

#Preview("Tab bar") {
    @Previewable @State var tab = AppTab.today
    ZStack(alignment: .bottom) {
        Palette.ground.ignoresSafeArea()
        FloatingTabBar(selection: $tab)
            .padding(.horizontal, Spacing.gutter)
    }
}
