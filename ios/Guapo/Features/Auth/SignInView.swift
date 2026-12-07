import SwiftUI

struct SignInView: View {
    @Environment(AppModel.self) private var app
    /// Built in init, not onAppear: the screen must never render empty.
    @State private var model: SignInModel
    @FocusState private var focus: Field?

    private enum Field { case email, code }

    init(auth: any AuthService) {
        _model = State(initialValue: SignInModel(auth: auth))
    }

    var body: some View {
        content(model)
    }

    private func content(_ model: SignInModel) -> some View {
        @Bindable var model = model
        return ScrollView {
            VStack(alignment: .leading, spacing: Spacing.xl) {
                VStack(alignment: .leading, spacing: Spacing.s) {
                    Kicker("Guapo")
                    EditorialTitle(lead: "Dress from what you ", emphasis: "own", trail: ".", size: 46)
                        .fixedSize(horizontal: false, vertical: true)
                    Text("Your closet, photographed once, styled every morning.")
                        .font(Typography.body)
                        .foregroundStyle(Palette.taupe)
                }
                .padding(.top, Spacing.xxl)

                switch model.step {
                case .email:
                    emailStep(model)
                case let .code(address):
                    codeStep(model, address: address)
                }

                if let problem = model.problem {
                    HStack(alignment: .firstTextBaseline, spacing: Spacing.xs) {
                        AccentDot()
                        Text(problem)
                            .font(Typography.small)
                            .foregroundStyle(Palette.ink)
                    }
                    .transition(.opacity)
                    .accessibilityElement(children: .combine)
                }

                if app.isDemo {
                    PaperCard {
                        VStack(alignment: .leading, spacing: Spacing.xxs) {
                            Kicker("Demo mode")
                            Text("No backend is configured, so this uses a sample closet. Any email and any 6 digits will sign you in.")
                                .font(Typography.small)
                                .foregroundStyle(Palette.taupe)
                        }
                    }
                }
            }
            .padding(.horizontal, Spacing.gutter)
            .padding(.bottom, Spacing.xl)
            .animation(.snappy(duration: 0.25), value: model.step)
            .animation(.snappy(duration: 0.25), value: model.problem)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Palette.ground)
    }

    @ViewBuilder
    private func emailStep(_ model: SignInModel) -> some View {
        @Bindable var model = model
        VStack(alignment: .leading, spacing: Spacing.l) {
            UnderlineField(label: "Email") {
                TextField("you@example.com", text: $model.email)
                    .textContentType(.emailAddress)
                    .keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.send)
                    .focused($focus, equals: .email)
                    .onSubmit { Task { await model.sendCode() } }
            }
            Button {
                Task { await model.sendCode() }
            } label: {
                ProgressLabel(title: "Email me a code", isWorking: model.isWorking)
            }
            .buttonStyle(.primaryCapsule)
            .disabled(!model.isEmailPlausible || model.isWorking)

            Text("You'll get a 6-digit code and a sign-in link. Use whichever is handier.")
                .font(Typography.small)
                .foregroundStyle(Palette.taupe)
        }
        .onAppear { focus = .email }
    }

    @ViewBuilder
    private func codeStep(_ model: SignInModel, address: String) -> some View {
        @Bindable var model = model
        VStack(alignment: .leading, spacing: Spacing.l) {
            Text("We sent a code to **\(address)**. Type it here, or tap the link in the email on this phone.")
                .font(Typography.body)
                .foregroundStyle(Palette.ink)
                .fixedSize(horizontal: false, vertical: true)

            UnderlineField(label: "6-digit code") {
                TextField("000000", text: $model.code)
                    .textContentType(.oneTimeCode)
                    .keyboardType(.numberPad)
                    .font(Typography.display(34))
                    .tracking(10)
                    .monospacedDigit()
                    .focused($focus, equals: .code)
                    .onChange(of: model.code) { _, code in
                        if code.count == SignInModel.codeLength { Task { await model.verify() } }
                    }
            }

            Button {
                Task { await model.verify() }
            } label: {
                ProgressLabel(title: "Sign in", isWorking: model.isWorking)
            }
            .buttonStyle(.primaryCapsule)
            .disabled(!model.isCodeComplete || model.isWorking)

            HStack {
                Button("Use a different email") { model.useDifferentEmail() }
                    .buttonStyle(.quiet)
                Spacer()
                TimelineView(.periodic(from: .now, by: 1)) { _ in
                    let wait = model.secondsUntilResend(at: ContinuousClock().now)
                    Button(wait > 0 ? "Resend in \(wait)s" : "Resend code") {
                        Task { await model.resend() }
                    }
                    .buttonStyle(.quiet)
                    .disabled(wait > 0 || model.isWorking)
                    .monospacedDigit()
                }
            }
        }
        .onAppear { focus = .code }
    }
}

/// Small caps label over a field with a hairline underline.
struct UnderlineField<Field: View>: View {
    let label: String
    @ViewBuilder let field: Field

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            Kicker(label)
            field
                .font(Typography.title(24))
                .foregroundStyle(Palette.ink)
                .padding(.vertical, Spacing.xs)
            Hairline()
        }
    }
}

/// A button title that swaps to a spinner while work is in flight.
struct ProgressLabel: View {
    let title: String
    let isWorking: Bool

    var body: some View {
        ZStack {
            Text(title).opacity(isWorking ? 0 : 1)
            if isWorking {
                ProgressView().tint(Palette.paper)
            }
        }
        .accessibilityLabel(isWorking ? "\(title), working" : title)
    }
}

#Preview {
    let app = AppModel.preview()
    SignInView(auth: app.auth)
        .appEnvironment(app)
}
