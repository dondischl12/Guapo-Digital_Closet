import SwiftUI

/// App-wide transient messages ("Added to your wardrobe", "Couldn't save").
@Observable
final class ToastCenter {
    struct Toast: Identifiable, Equatable {
        enum Style { case confirmation, problem }

        let id = UUID()
        let message: String
        let style: Style

        static func == (lhs: Toast, rhs: Toast) -> Bool { lhs.id == rhs.id }
    }

    private(set) var current: Toast?
    private var dismissTask: Task<Void, Never>?

    func show(_ message: String, style: Toast.Style = .confirmation) {
        dismissTask?.cancel()
        withAnimation(.spring(duration: 0.35)) { current = Toast(message: message, style: style) }
        dismissTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(style == .problem ? 4.5 : 2.6))
            guard !Task.isCancelled else { return }
            self?.dismiss()
        }
    }

    func show(_ error: UserFacingError) {
        show(error.message, style: .problem)
    }

    func dismiss() {
        withAnimation(.easeOut(duration: 0.25)) { current = nil }
    }
}

struct ToastOverlay: View {
    let center: ToastCenter

    var body: some View {
        VStack {
            if let toast = center.current {
                HStack(spacing: Spacing.s) {
                    if toast.style == .problem {
                        AccentDot()
                    } else {
                        Image(systemName: "checkmark")
                            .font(.footnote.weight(.semibold))
                            .accessibilityHidden(true)
                    }
                    Text(toast.message)
                        .font(Typography.bodyEmphasis)
                        .multilineTextAlignment(.leading)
                }
                .foregroundStyle(Palette.ink)
                .padding(.horizontal, Spacing.m + 2)
                .padding(.vertical, Spacing.s)
                .glassEffect(.regular.tint(Palette.paper.opacity(0.7)), in: .capsule)
                .paperShadow()
                .padding(.horizontal, Spacing.gutter)
                .transition(.move(edge: .top).combined(with: .opacity))
                .onTapGesture { center.dismiss() }
                .accessibilityAddTraits(.isStaticText)
                .onAppear {
                    AccessibilityNotification.Announcement(toast.message).post()
                }
                .id(toast.id)
            }
            Spacer()
        }
        .padding(.top, Spacing.xs)
        .animation(.spring(duration: 0.35), value: center.current)
    }
}
