import GuapoCore
import SwiftData
import SwiftUI

extension View {
    /// Injects every store a screen might read. Used by the app root and previews.
    func appEnvironment(_ model: AppModel) -> some View {
        environment(model)
            .environment(model.closet)
            .environment(model.fitProfile)
            .environment(model.images)
            .environment(model.today)
            .environment(model.weather)
            .environment(model.toasts)
    }
}

extension AppModel {
    /// The sample closet, signed in, with no simulated latency. Keeps nothing:
    /// no cache, no photo files, and a defaults domain wiped on every launch,
    /// so previews and the unit-test host never touch the real app's state.
    static func preview() -> AppModel {
        let suite = "app.guapo.preview"
        let defaults = UserDefaults(suiteName: suite) ?? .standard
        defaults.removePersistentDomain(forName: suite)
        return AppModel(
            configuration: AppConfiguration(backend: .demo(reason: "Preview")),
            backend: DemoBackend(latency: .zero),
            cacheContainer: nil,
            defaults: defaults,
            imageDirectory: nil
        )
    }
}

/// `#Preview(traits: .sampleCloset)`: one signed-in demo app shared by all
/// previews in a canvas, so screens render with real-looking data.
struct SampleClosetPreview: PreviewModifier {
    static func makeSharedContext() async throws -> AppModel {
        let model = AppModel.preview()
        model.start()
        // Let the demo session and closet load before the first render.
        for _ in 0..<50 where model.closet.items.isEmpty {
            try await Task.sleep(for: .milliseconds(20))
        }
        return model
    }

    func body(content: Content, context: AppModel) -> some View {
        content.appEnvironment(context)
    }
}

extension PreviewTrait where T == Preview.ViewTraits {
    static var sampleCloset: Self { .modifier(SampleClosetPreview()) }
}
