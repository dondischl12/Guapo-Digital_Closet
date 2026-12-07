import GuapoCore
import SwiftUI

/// Today: one look laid flat, built from your closet and leaning on the
/// pieces you've been passing over. Tap a piece to swap it.
struct TodayView: View {
    @Environment(AppModel.self) private var app
    @Environment(TodayModel.self) private var today
    @Environment(ClosetStore.self) private var closet
    @Environment(ToastCenter.self) private var toasts

    @State private var swapSlot: OutfitSlot?
    @State private var shuffles = 0

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.m + 2) {
                    header
                    content
                }
                .padding(.horizontal, Spacing.gutter)
                .padding(.top, Spacing.s)
                .padding(.bottom, Spacing.l)
            }
            .scrollIndicators(.hidden)
            .background(Palette.ground)
            .toolbarVisibility(.hidden, for: .navigationBar)
            .refreshable { await app.refresh() }
            // `initial`: a closet already loaded from the cache builds the first
            // look straight away instead of waiting for the network.
            .onChange(of: closet.items, initial: true) { today.closetDidChange() }
            .sheet(item: $swapSlot) { slot in
                SwapSheet(slot: slot)
                    .presentationDetents([.medium, .large])
                    .presentationCornerRadius(Radius.sheet)
                    .presentationBackground(Palette.ground)
            }
        }
    }

    // MARK: Sections

    private var header: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            Kicker("Look · \(Date.now.formatted(.dateTime.weekday(.wide)))")
            if today.look.isEmpty {
                EditorialTitle(lead: "Good ", emphasis: greeting)
            } else {
                EditorialTitle(lead: today.name.lead, emphasis: today.name.emphasis)
                    .contentTransition(.opacity)
                    .animation(.easeInOut(duration: 0.25), value: today.name.emphasis)
            }
        }
    }

    @ViewBuilder
    private var content: some View {
        if closet.items.isEmpty, closet.phase == .loading || closet.phase == .idle {
            LinenSurface(cornerRadius: Radius.stage)
                .aspectRatio(FlatLayLayout.stageAspectRatio, contentMode: .fit)
                .overlay { ProgressView().tint(Palette.taupe) }
                .accessibilityLabel("Loading your closet")
        } else if closet.items.isEmpty, case let .failed(error) = closet.phase {
            failedState(error)
        } else if !today.canBuildLook {
            emptyState
        } else {
            lookSection
        }
    }

    private var lookSection: some View {
        VStack(alignment: .leading, spacing: Spacing.m + 2) {
            FlatLayView(
                pieces: today.pieces,
                tag: today.staleTag,
                onSelect: { swapSlot = $0 }
            )

            if !today.reason.isEmpty {
                Text(today.reason)
                    .font(Typography.reason)
                    .foregroundStyle(Palette.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .contentTransition(.opacity)
                    .animation(.easeInOut(duration: 0.25), value: today.reason)
            }

            chips
            actions
        }
    }

    private var chips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.xs) {
                ChoiceChip(title: "Rediscover", isSelected: today.rediscover, showsAccentDot: true) {
                    today.toggleRediscover()
                }
                .accessibilityHint("Builds the look around a piece you haven't worn in a while")
                if today.hasOuterwear {
                    ChoiceChip(title: "Layer", isSelected: today.includeLayer) { today.toggleLayer() }
                }
                if today.hasAccessories {
                    ChoiceChip(title: "Accessory", isSelected: today.includeAccessory) { today.toggleAccessory() }
                }
            }
        }
        .scrollClipDisabled()
    }

    private var actions: some View {
        HStack(spacing: Spacing.s) {
            if today.wornToday {
                // A confirmation, not a dimmed button: it should read as done,
                // at full contrast. Editing the look brings the button back.
                Label("Worn today", systemImage: "checkmark")
                    .font(Typography.button)
                    .foregroundStyle(Palette.ink)
                    .frame(maxWidth: .infinity, minHeight: Metrics.primaryButtonHeight)
                    .background(Capsule().strokeBorder(Palette.outline, lineWidth: 1))
                    .accessibilityElement(children: .combine)
                    .transition(.opacity)
            } else {
                Button {
                    Task { await wear() }
                } label: {
                    ProgressLabel(title: "Wear this look", isWorking: today.isLogging)
                }
                .buttonStyle(.primaryCapsule)
                .disabled(today.isLogging || today.look.isEmpty)
                .transition(.opacity)
            }

            Button {
                shuffles += 1
                withAnimation { today.shuffle() }
            } label: {
                Image(systemName: "shuffle")
                    .font(.system(size: 18, weight: .medium))
            }
            .buttonStyle(.ghostCircle)
            .accessibilityLabel("Shuffle the look")
            .sensoryFeedback(.impact(weight: .light), trigger: shuffles)
        }
        .sensoryFeedback(.success, trigger: today.wornToday) { _, worn in worn }
    }

    private var emptyState: some View {
        VStack(alignment: .leading, spacing: Spacing.l) {
            LinenSurface(cornerRadius: Radius.stage)
                .aspectRatio(FlatLayLayout.stageAspectRatio, contentMode: .fit)
                .overlay {
                    VStack(spacing: Spacing.s) {
                        EditorialTitle(lead: "Lay out your first ", emphasis: "look", size: 28)
                            .multilineTextAlignment(.center)
                        Text(
                            closet.items.isEmpty
                                ? "Photograph a top, some bottoms and a pair of shoes. Today does the rest."
                                : "Today needs at least a top and bottoms (or a dress) that aren't in the wash."
                        )
                        .font(Typography.body)
                        .foregroundStyle(Palette.taupe)
                        .multilineTextAlignment(.center)
                    }
                    .padding(Spacing.xl)
                }
            Button("Add a piece") { app.isAddingItem = true }
                .buttonStyle(.primaryCapsule)
        }
    }

    private func failedState(_ error: UserFacingError) -> some View {
        VStack(alignment: .leading, spacing: Spacing.m) {
            Text(error.message)
                .font(Typography.body)
                .foregroundStyle(Palette.ink)
            Button("Try again") { Task { await app.refresh() } }
                .buttonStyle(.outlineCapsule)
        }
        .padding(.top, Spacing.xl)
    }

    // MARK: Actions

    private func wear() async {
        do {
            try await today.wear()
            toasts.show("Logged. Wear it well.")
        } catch {
            toasts.show(.from(error, while: "log this look"))
        }
    }

    private var greeting: String {
        switch Calendar.current.component(.hour, from: .now) {
        case 5..<12: "morning"
        case 12..<17: "afternoon"
        default: "evening"
        }
    }
}

#Preview(traits: .sampleCloset) {
    TodayView()
}
