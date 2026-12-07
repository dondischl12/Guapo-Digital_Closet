import GuapoCore
import SwiftUI

/// Where the forecast is for: your approximate location, or a city you pick
/// (for when location is off, or you're dressing for somewhere else).
struct WeatherPlaceSheet: View {
    @Environment(WeatherService.self) private var weather
    @Environment(TodayModel.self) private var today
    @Environment(\.dismiss) private var dismiss

    @State private var query = ""
    @State private var results: [OpenMeteo.Place] = []
    @State private var isSearching = false
    @State private var searchFailed = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.l) {
                VStack(alignment: .leading, spacing: Spacing.xs) {
                    Kicker("Weather")
                    EditorialTitle(lead: "Dressing for ", emphasis: "where?", size: 32)
                    Text("The forecast shapes every look: layers, fabrics, and shoes that can take rain.")
                        .font(Typography.small)
                        .foregroundStyle(Palette.taupe)
                        .fixedSize(horizontal: false, vertical: true)
                }

                Button {
                    Task {
                        await weather.useCurrentLocation()
                        restyleAndClose()
                    }
                } label: {
                    Label("Use my location", systemImage: "location")
                }
                .buttonStyle(.outlineCapsule)

                if weather.status == .needsPlace {
                    Text("Location is off for Guapo. Turn it on in Settings, or pick a city below.")
                        .font(Typography.small)
                        .foregroundStyle(Palette.taupe)
                        .fixedSize(horizontal: false, vertical: true)
                }

                searchField

                if isSearching {
                    ProgressView().tint(Palette.taupe).frame(maxWidth: .infinity)
                } else if searchFailed {
                    Text("Couldn't search right now. Check your connection and try again.")
                        .font(Typography.small)
                        .foregroundStyle(Palette.taupe)
                } else {
                    VStack(spacing: 0) {
                        ForEach(results) { place in
                            Button {
                                Task {
                                    await weather.choose(place)
                                    restyleAndClose()
                                }
                            } label: {
                                HStack {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(place.name).font(Typography.bodyEmphasis)
                                        if let detail = [place.region, place.country].compactMap(\.self).first {
                                            Text(detail).font(Typography.small).foregroundStyle(Palette.taupe)
                                        }
                                    }
                                    Spacer()
                                }
                                .foregroundStyle(Palette.ink)
                                .padding(.vertical, Spacing.s)
                                .frame(minHeight: Metrics.minTapTarget)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(place.label)
                            Hairline()
                        }
                    }
                }
            }
            .padding(Spacing.gutter)
        }
        .scrollDismissesKeyboard(.interactively)
        .task(id: query) { await search() }
    }

    private var searchField: some View {
        HStack(spacing: Spacing.xs) {
            Image(systemName: "magnifyingglass")
                .font(Typography.body)
                .foregroundStyle(Palette.taupe)
                .accessibilityHidden(true)
            TextField("Search for a city", text: $query)
                .font(Typography.body)
                .textInputAutocapitalization(.words)
                .autocorrectionDisabled()
                .submitLabel(.search)
        }
        .padding(.horizontal, Spacing.m)
        .frame(minHeight: Metrics.minTapTarget)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Palette.paper))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Palette.hairline, lineWidth: 1))
    }

    /// Debounced: waits for a pause in typing, and a newer query cancels this one.
    private func search() async {
        searchFailed = false
        guard query.trimmingCharacters(in: .whitespaces).count >= 2 else {
            results = []
            return
        }
        do {
            try await Task.sleep(for: .milliseconds(350))
            isSearching = true
            defer { isSearching = false }
            results = try await weather.search(query)
        } catch is CancellationError {
            return
        } catch {
            searchFailed = true
        }
    }

    private func restyleAndClose() {
        today.restyle()
        dismiss()
    }
}

#Preview(traits: .sampleCloset) {
    Color.clear.sheet(isPresented: .constant(true)) { WeatherPlaceSheet() }
}
