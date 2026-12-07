import SwiftUI

/// Chooses between sign-in and the app, following the auth session.
struct RootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        ZStack {
            Palette.ground.ignoresSafeArea()
            switch model.session {
            case .launching:
                LaunchView()
            case .signedOut:
                SignInView(auth: model.auth)
                    .transition(.opacity)
            case .signedIn:
                MainView()
                    .transition(.opacity)
            }
        }
        .animation(.easeInOut(duration: 0.3), value: model.session)
        .overlay(alignment: .top) {
            ToastOverlay(center: model.toasts)
        }
        .tint(Palette.ink)
    }
}

/// The first frame: matches the launch screen color, with the wordmark.
private struct LaunchView: View {
    var body: some View {
        Text("Guapo")
            .font(Typography.display(44, italic: true))
            .foregroundStyle(Palette.ink)
            .accessibilityLabel("Guapo is loading")
    }
}

#Preview("Signed in", traits: .sampleCloset) {
    RootView()
}
