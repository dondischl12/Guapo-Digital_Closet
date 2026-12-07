import SwiftUI
import UIKit

/// The four tabs under a floating glass tab bar.
///
/// Tabs stay alive when you switch away (each keeps its scroll position and
/// navigation stack), which is why this is a ZStack and not a TabView: the
/// system TabView can't host this floating pill design.
struct MainView: View {
    @Environment(AppModel.self) private var model

    /// Room for the floating bar under scrolling content.
    private static let barClearance: CGFloat = 84

    var body: some View {
        @Bindable var model = model
        ZStack(alignment: .bottom) {
            ZStack {
                ForEach(AppTab.allCases) { tab in
                    let isSelected = model.selectedTab == tab
                    content(for: tab)
                        .safeAreaInset(edge: .bottom, spacing: 0) {
                            Color.clear.frame(height: Self.barClearance)
                        }
                        .opacity(isSelected ? 1 : 0)
                        .allowsHitTesting(isSelected)
                        .accessibilityHidden(!isSelected)
                }
            }
            FloatingTabBar(selection: $model.selectedTab)
                .padding(.horizontal, Spacing.gutter)
                .padding(.bottom, Spacing.xxs)
                // Stays at the bottom, behind the keyboard, instead of riding on top of it.
                .ignoresSafeArea(.keyboard, edges: .bottom)
        }
        .onChange(of: model.selectedTab) {
            // Hidden tabs stay alive, so a field focused in one would keep the
            // keyboard up and take typing while invisible. Ending editing also
            // commits a half-typed fit note.
            UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        }
        .fullScreenCover(isPresented: $model.isAddingItem) {
            if let owner = model.account?.userID {
                AddItemFlow(model: AddItemModel(
                    backend: model.backend,
                    closet: model.closet,
                    images: model.images,
                    ownerID: owner
                ))
                .appEnvironment(model)
            }
        }
    }

    @ViewBuilder
    private func content(for tab: AppTab) -> some View {
        switch tab {
        case .today: TodayView()
        case .wardrobe: WardrobeView()
        case .fit: FitProfileView()
        case .tryOn: TryOnView()
        }
    }
}

#Preview(traits: .sampleCloset) {
    MainView()
}
