import Foundation
import Observation
import OSLog

/// Email → 6-digit code (or tap the magic link in the same email).
@Observable
final class SignInModel {
    enum Step: Equatable {
        case email
        case code(sentTo: String)
    }

    static let codeLength = 6
    static let resendCooldown: Duration = .seconds(60)

    var email = ""
    var code = "" {
        didSet {
            let digits = String(code.filter(\.isNumber).prefix(Self.codeLength))
            if digits != code { code = digits }
        }
    }

    private(set) var step: Step = .email
    private(set) var isWorking = false
    private(set) var problem: String?
    private(set) var resendAvailableAt: ContinuousClock.Instant?

    @ObservationIgnored private let auth: any AuthService
    @ObservationIgnored private let clock = ContinuousClock()

    init(auth: any AuthService) {
        self.auth = auth
    }

    var normalizedEmail: String {
        email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    var isEmailPlausible: Bool {
        normalizedEmail.wholeMatch(of: /[^@\s]+@[^@\s]+\.[^@\s]{2,}/) != nil
    }

    var isCodeComplete: Bool { code.count == Self.codeLength }

    func secondsUntilResend(at now: ContinuousClock.Instant) -> Int {
        guard let resendAvailableAt, resendAvailableAt > now else { return 0 }
        return Int((resendAvailableAt - now).components.seconds) + 1
    }

    func sendCode() async {
        guard isEmailPlausible, !isWorking else {
            if !isEmailPlausible { problem = "That doesn't look like an email address." }
            return
        }
        let address = normalizedEmail
        await run(action: "send the code") {
            try await auth.sendCode(to: address)
            code = ""
            step = .code(sentTo: address)
            resendAvailableAt = clock.now.advanced(by: Self.resendCooldown)
        }
    }

    func resend() async {
        guard case .code = step, secondsUntilResend(at: clock.now) == 0 else { return }
        await sendCode()
    }

    func verify() async {
        guard case let .code(address) = step, isCodeComplete, !isWorking else { return }
        let token = code
        await run(action: "sign in") {
            try await auth.verify(email: address, code: token)
            // AppModel follows the auth stream and swaps to the app.
        }
        if problem != nil { code = "" }
    }

    func useDifferentEmail() {
        step = .email
        code = ""
        problem = nil
    }

    private func run(action: String, _ work: () async throws -> Void) async {
        isWorking = true
        problem = nil
        defer { isWorking = false }
        do {
            try await work()
        } catch {
            Log.auth.notice("Sign-in step failed: \(String(describing: error), privacy: .public)")
            problem = UserFacingError.from(error, while: action).message
        }
    }
}
