import SwiftUI

@main
struct GuapoApp: App {
    @State private var model: AppModel
    @Environment(\.scenePhase) private var scenePhase

    init() {
        // Unit tests run inside the app: give them the offline sample closet
        // so a test run never touches the network or your real account.
        let isRunningTests = ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil
        _model = State(initialValue: isRunningTests ? .preview() : .live())
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .appEnvironment(model)
                .task { model.start() }
                .onOpenURL { url in
                    Task { await model.handle(url) }
                }
                .onChange(of: scenePhase) { _, phase in
                    guard phase == .active else { return }
                    model.today.checkForNewDay()
                    Task { await model.refresh() }
                }
        }
    }
}
