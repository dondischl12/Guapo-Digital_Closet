import GuapoCore
import SwiftUI

/// Today: three looks for the day you describe, laid flat. Swipe between
/// them, tap a piece to swap it, and tell the stylist where you're going.
struct TodayView: View {
    @Environment(AppModel.self) private var app
    @Environment(TodayModel.self) private var today
    @Environment(ClosetStore.self) private var closet
    @Environment(WeatherService.self) private var weather
    @Environment(ToastCenter.self) private var toasts

    @State private var swapSlot: OutfitSlot?
    @State private var page: Int?
    @State private var shuffles = 0
    @State private var showsPlaces = false
    @State private var showsInspo = false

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
            .scrollDismissesKeyboard(.interactively)
            .clearsTabBar()
            .background(Palette.ground)
            .toolbarVisibility(.hidden, for: .navigationBar)
            .refreshable { await app.refresh() }
            // `initial`: a closet already loaded from the cache styles the day
            // straight away instead of waiting for the network.
            .onChange(of: closet.items, initial: true) { today.closetDidChange() }
            .onChange(of: today.selection, initial: true) { page = today.selection }
            .onChange(of: page) { if let page, page != today.selection { today.selection = page } }
            .sheet(item: $swapSlot) { slot in
                SwapSheet(slot: slot)
                    .presentationDetents([.medium, .large])
                    .presentationCornerRadius(Radius.sheet)
                    .presentationBackground(Palette.ground)
            }
            .sheet(isPresented: $showsPlaces) {
                WeatherPlaceSheet()
                    .presentationDetents([.medium, .large])
                    .presentationCornerRadius(Radius.sheet)
                    .presentationBackground(Palette.ground)
            }
            .sheet(isPresented: $showsInspo) {
                InspoSheet(model: InspoModel(app: app))
                    .presentationCornerRadius(Radius.sheet)
                    .presentationBackground(Palette.ground)
            }
        }
    }

    // MARK: Header

    private var header: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            WeatherKicker { showsPlaces = true }
            if let current = today.current {
                let title = Copy.titleParts(current.name)
                EditorialTitle(lead: title.lead, emphasis: title.emphasis)
                    .contentTransition(.opacity)
                    .animation(.easeInOut(duration: 0.25), value: current.name)
            } else {
                EditorialTitle(lead: "Good ", emphasis: greeting)
            }
        }
    }

    // MARK: Content

    @ViewBuilder
    private var content: some View {
        if closet.items.isEmpty, closet.phase == .loading || closet.phase == .idle {
            stagePlaceholder("Loading your closet")
        } else if closet.items.isEmpty, case let .failed(error) = closet.phase {
            failedState(error)
        } else if !today.canBuildLook, today.looks.isEmpty {
            emptyState
        } else {
            occasionChips
            if let pinned = today.pinnedItem { pinnedChip(pinned) }
            if today.looks.isEmpty {
                stagePlaceholder("Styling your day")
            } else {
                lookSection
            }
            tuneSection
        }
    }

    private var occasionChips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.xs) {
                ForEach(Occasion.allCases) { occasion in
                    ChoiceChip(title: occasion.label, isSelected: today.occasion == occasion) {
                        today.setOccasion(occasion)
                    }
                }
            }
        }
        .scrollClipDisabled()
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Occasion")
    }

    private func pinnedChip(_ item: Item) -> some View {
        Button {
            today.unpin()
        } label: {
            HStack(spacing: Spacing.xs) {
                Text("Built around \(item.name)")
                    .font(Typography.small)
                    .lineLimit(2)
                Image(systemName: "xmark")
                    .font(.caption2.weight(.semibold))
                    .accessibilityHidden(true)
            }
            .foregroundStyle(Palette.ink)
            .padding(.horizontal, Spacing.s)
            .padding(.vertical, Spacing.xs)
            .frame(minHeight: Metrics.minTapTarget)
            .background(Capsule().fill(Palette.paper))
            .overlay(Capsule().strokeBorder(Palette.hairline, lineWidth: 1))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Built around \(item.name)")
        .accessibilityHint("Removes the pin and styles the day again")
    }

    private var lookSection: some View {
        VStack(alignment: .leading, spacing: Spacing.m) {
            stagePager
            if today.looks.count > 1 || today.current?.source == .local { pageControl }
            if let current = today.current {
                Text(current.reason)
                    .font(Typography.reason)
                    .foregroundStyle(Palette.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .contentTransition(.opacity)
                    .animation(.easeInOut(duration: 0.25), value: current.reason)
            }
            notes
            if let layer = today.weatherNudge { nudgeCard(layer) }
            if !today.addableSlots.isEmpty { addRow }
            actions
        }
    }

    // MARK: Stage

    private var stagePager: some View {
        ScrollView(.horizontal) {
            LazyHStack(spacing: Spacing.s) {
                ForEach(Array(today.looks.enumerated()), id: \.offset) { index, styled in
                    let isCurrent = index == today.selection
                    FlatLayView(
                        pieces: today.pieces(of: styled.look),
                        tag: today.tag(for: styled.look),
                        onSelect: isCurrent ? { swapSlot = $0 } : nil
                    )
                    .containerRelativeFrame(.horizontal)
                    .id(index)
                    .accessibilityHidden(!isCurrent)
                }
            }
            .scrollTargetLayout()
        }
        .scrollTargetBehavior(.viewAligned)
        .scrollPosition(id: $page)
        .scrollIndicators(.hidden)
        .scrollClipDisabled()
        .overlay {
            if today.phase == .styling {
                RoundedRectangle(cornerRadius: Radius.stage, style: .continuous)
                    .fill(Palette.ground.opacity(0.6))
                    .overlay { stylingLabel("Styling your day") }
                    .transition(.opacity)
            }
        }
        .animation(.easeInOut(duration: 0.25), value: today.phase)
    }

    private func stagePlaceholder(_ label: String) -> some View {
        LinenSurface(cornerRadius: Radius.stage)
            .aspectRatio(FlatLayLayout.stageAspectRatio, contentMode: .fit)
            .overlay { stylingLabel(label) }
    }

    private func stylingLabel(_ text: String) -> some View {
        VStack(spacing: Spacing.s) {
            ProgressView().tint(Palette.taupe)
            Text(text)
                .font(Typography.reason)
                .foregroundStyle(Palette.taupe)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(text)
    }

    /// Dots under the stage, one per look; also the VoiceOver way between looks.
    private var pageControl: some View {
        HStack(spacing: Spacing.xs) {
            if today.looks.count > 1 {
                ForEach(today.looks.indices, id: \.self) { index in
                    Capsule()
                        .fill(index == today.selection ? Palette.ink : Palette.outline)
                        .frame(width: index == today.selection ? 18 : 6, height: 6)
                        .frame(minWidth: 18, minHeight: Metrics.minTapTarget / 2)
                        .contentShape(Rectangle())
                        .onTapGesture { withAnimation { page = index } }
                }
            }
            Spacer(minLength: Spacing.s)
            if today.current?.source == .local {
                Label("Styled on your phone", systemImage: "iphone")
                    .font(Typography.small)
                    .foregroundStyle(Palette.taupe)
            }
        }
        .animation(.snappy(duration: 0.2), value: today.selection)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(pageAccessibilityLabel)
        .accessibilityValue(today.current?.name ?? "")
        .accessibilityAdjustableAction { direction in
            switch direction {
            case .increment: page = min(today.selection + 1, today.looks.count - 1)
            case .decrement: page = max(today.selection - 1, 0)
            @unknown default: break
            }
        }
    }

    private var pageAccessibilityLabel: String {
        let position = "Look \(today.selection + 1) of \(today.looks.count)"
        return today.current?.source == .local ? "\(position), styled on your phone" : position
    }

    @ViewBuilder
    private var notes: some View {
        let lines = [today.readAs, today.note, Copy.relaxedNote(today.relaxed)].compactMap(\.self)
        if !lines.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.xxs) {
                ForEach(lines, id: \.self) { line in
                    Text(line)
                        .font(Typography.small)
                        .foregroundStyle(Palette.taupe)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    private func nudgeCard(_ layer: Item) -> some View {
        PaperCard {
            VStack(alignment: .leading, spacing: Spacing.s) {
                HStack(spacing: Spacing.xs) {
                    AccentDot()
                    Text("The forecast turned")
                        .font(Typography.bodyEmphasis)
                        .foregroundStyle(Palette.ink)
                }
                Text("Now \(weather.brief?.summary ?? "colder"). Add the \(layer.name.lowercased())?")
                    .font(Typography.body)
                    .foregroundStyle(Palette.ink)
                    .fixedSize(horizontal: false, vertical: true)
                HStack(spacing: Spacing.s) {
                    Button("Add it") { withAnimation { today.applyWeatherNudge() } }
                        .buttonStyle(.outlineCapsule)
                    Button("Not today") { withAnimation { today.dismissWeatherNudge() } }
                        .buttonStyle(.quiet)
                }
            }
        }
        .transition(.opacity)
    }

    static func addLabel(for slot: OutfitSlot) -> String {
        switch slot {
        case .shoes: "Add shoes"
        case .outerwear: "Add outerwear"
        case .layer: "Add a layer"
        default: "Add an accessory"
        }
    }

    private var addRow: some View {
        FlowLayout(spacing: Spacing.m) {
            ForEach(today.addableSlots) { slot in
                Button {
                    swapSlot = slot
                } label: {
                    Label(Self.addLabel(for: slot), systemImage: "plus")
                }
                .buttonStyle(.quiet)
            }
        }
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
                .disabled(today.isLogging || today.current == nil || today.phase == .styling)
                .transition(.opacity)
            }

            Button {
                shuffles += 1
                today.shuffle()
            } label: {
                Image(systemName: "shuffle")
                    .font(.system(size: 18, weight: .medium))
            }
            .buttonStyle(.ghostCircle)
            .disabled(today.phase == .styling)
            .accessibilityLabel("Three more looks")
            .sensoryFeedback(.impact(weight: .light), trigger: shuffles)
        }
        .sensoryFeedback(.success, trigger: today.wornToday) { _, worn in worn }
    }

    // MARK: Tuning

    private var tuneSection: some View {
        VStack(alignment: .leading, spacing: Spacing.m) {
            Hairline()
            Kicker("Tune today")
            DescribeField(text: today.request ?? "") { today.setRequest($0) }
            FlowLayout(spacing: Spacing.xs) {
                ChoiceChip(title: "Long day on my feet", isSelected: today.context.wantsComfort) {
                    today.toggleComfort()
                }
                .disabled(today.occasion.impliesComfort)
                .accessibilityHint("Leaves out dress shoes and stiff fabrics")
                ChoiceChip(title: "Rediscover", isSelected: today.rediscover, showsAccentDot: true) {
                    today.toggleRediscover()
                }
                .accessibilityHint("Every look includes a piece you haven't worn in a month or more")
            }
            Button {
                showsInspo = true
            } label: {
                Label("Match an inspo photo", systemImage: "photo.on.rectangle.angled")
            }
            .buttonStyle(.outlineCapsule)
        }
        .padding(.top, Spacing.s)
    }

    // MARK: States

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
                                ? "Start with a top and bottoms or a dress. Pick several photos at once, one piece per photo."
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

/// "Cocktail", "old money but not try-hard": a dress code or vibe in your
/// words. Sent when you press return or leave the field, not on every key.
private struct DescribeField: View {
    let text: String
    let onCommit: (String) -> Void

    @State private var draft = ""
    @FocusState private var isFocused: Bool

    var body: some View {
        HStack(spacing: Spacing.xs) {
            Image(systemName: "text.quote")
                .font(Typography.body)
                .foregroundStyle(Palette.taupe)
                .accessibilityHidden(true)
            TextField("Dress code or vibe, like “cocktail”", text: $draft, axis: .vertical)
                .font(Typography.body)
                .foregroundStyle(Palette.ink)
                .lineLimit(1...3)
                .submitLabel(.done)
                .focused($isFocused)
                .onChange(of: draft) { _, new in
                    // A vertical field takes return as a newline: treat it as done.
                    if new.contains("\n") {
                        draft = new.replacingOccurrences(of: "\n", with: "")
                        isFocused = false
                    } else if new.count > StyleContext.maxRequestLength {
                        draft = String(new.prefix(StyleContext.maxRequestLength))
                    }
                }
                .accessibilityLabel("Dress code or vibe")
            if !draft.isEmpty {
                Button {
                    draft = ""
                    onCommit("")
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(Typography.body)
                        .foregroundStyle(Palette.taupe)
                }
                .buttonStyle(.plain)
                .frame(minWidth: Metrics.minTapTarget, minHeight: Metrics.minTapTarget)
                .accessibilityLabel("Clear")
            }
        }
        .padding(.leading, Spacing.m)
        .padding(.vertical, Spacing.xxs)
        .frame(minHeight: Metrics.minTapTarget)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Palette.paper))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Palette.hairline, lineWidth: 1))
        .onAppear { draft = text }
        .onChange(of: text) { _, new in if !isFocused { draft = new } }
        .onChange(of: isFocused) { _, focused in if !focused { onCommit(draft) } }
    }
}

/// "Wednesday · 6–11° · rain likely from 3 pm". Tap to choose where.
private struct WeatherKicker: View {
    @Environment(WeatherService.self) private var weather
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.xxs) {
                Kicker(text)
                    .multilineTextAlignment(.leading)
                Image(systemName: "chevron.down")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(Palette.taupe)
                    .accessibilityHidden(true)
            }
            .frame(minHeight: Metrics.minTapTarget / 2)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(accessibilityText)
        .accessibilityHint("Choose where the forecast is for")
    }

    private var text: String {
        let weekday = Date.now.formatted(.dateTime.weekday(.wide))
        if let brief = weather.brief {
            let place = weather.placeName.map { " · \($0)" } ?? ""
            // A word joiner after the dash keeps "8–11°" on one line when large
            // text wraps the kicker.
            let summary = brief.summary.replacingOccurrences(of: "–", with: "–\u{2060}")
            return "\(weekday) · \(summary)\(place)"
        }
        return switch weather.status {
        case .needsPlace: "\(weekday) · Set your city for weather"
        case .loading: "\(weekday) · Checking the weather"
        default: weekday
        }
    }

    private var accessibilityText: String {
        guard let brief = weather.brief else { return text }
        var parts = [
            Date.now.formatted(.dateTime.weekday(.wide)),
            "feels like \(Int(brief.lowC.rounded())) to \(Int(brief.highC.rounded())) degrees",
        ]
        if brief.wet {
            parts.append(brief.wetFrom.map { "rain likely from \($0.formatted(date: .omitted, time: .shortened))" } ?? "rain likely")
        }
        if brief.windy { parts.append("windy") }
        if let place = weather.placeName { parts.append("in \(place)") }
        return parts.joined(separator: ", ")
    }
}

#Preview(traits: .sampleCloset) {
    TodayView()
}
