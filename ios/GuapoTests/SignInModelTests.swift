import Foundation
import Testing
@testable import Guapo

@Suite("Sign in")
struct SignInModelTests {
    let auth = StubAuth()
    let model: SignInModel

    init() {
        model = SignInModel(auth: auth)
    }

    @Test(arguments: [
        ("me@example.com", true), ("  Me@Example.COM \n", true), ("first.last+closet@mail.co.uk", true),
        ("nope", false), ("a@b", false), ("a@b.c", false), ("two@@example.com", false), ("sp ace@example.com", false),
    ])
    func emailsArePlausibleOrNot(email: String, plausible: Bool) {
        model.email = email
        #expect(model.isEmailPlausible == plausible)
    }

    @Test func emailsAreTrimmedAndLowercased() {
        model.email = "  Me@Example.COM \n"
        #expect(model.normalizedEmail == "me@example.com")
    }

    @Test func theCodeFieldKeepsSixDigits() {
        model.code = "12a34 5678"
        #expect(model.code == "123456")
        #expect(model.isCodeComplete)
        model.code = "12"
        #expect(!model.isCodeComplete)
    }

    @Test func sendingMovesToTheCodeStep() async {
        model.email = " Me@Example.com "
        await model.sendCode()
        #expect(auth.sentTo == ["me@example.com"])
        #expect(model.step == .code(sentTo: "me@example.com"))
        #expect(model.problem == nil)
        #expect((59...60).contains(model.secondsUntilResend(at: .now)))
    }

    @Test func anImplausibleEmailIsExplainedNotSent() async {
        model.email = "nope"
        await model.sendCode()
        #expect(auth.sentTo.isEmpty)
        #expect(model.step == .email)
        #expect(model.problem == "That doesn't look like an email address.")
    }

    @Test func resendWaitsForTheCooldown() async {
        model.email = "me@example.com"
        await model.sendCode()
        await model.resend()
        #expect(auth.sentTo.count == 1)
    }

    @Test func aRateLimitSaysHowLongToWait() async {
        auth.sendError = BackendError.rateLimited(retryAfterSeconds: 42)
        model.email = "me@example.com"
        await model.sendCode()
        #expect(model.step == .email)
        #expect(model.problem == "Too many tries. You can try again in 42 seconds.")
        #expect(!model.isWorking)
    }

    @Test func aWrongCodeClearsTheFieldForAnotherTry() async {
        model.email = "me@example.com"
        await model.sendCode()
        auth.verifyError = BackendError.invalidCode
        model.code = "000000"
        await model.verify()
        #expect(auth.verified.map(\.code) == ["000000"])
        #expect(model.code.isEmpty)
        #expect(model.problem == "That code didn't work. Check the latest email, or send a new one.")
    }

    @Test func anIncompleteCodeIsNotSent() async {
        model.email = "me@example.com"
        await model.sendCode()
        model.code = "123"
        await model.verify()
        #expect(auth.verified.isEmpty)
    }

    @Test func aRightCodeIsSentForTheAddressItWentTo() async {
        model.email = "Me@Example.com"
        await model.sendCode()
        model.email = "someone-else@example.com"
        model.code = "123456"
        await model.verify()
        #expect(auth.verified.first?.email == "me@example.com")
        #expect(model.problem == nil)
    }

    @Test func usingADifferentEmailStartsOver() async {
        model.email = "me@example.com"
        await model.sendCode()
        model.code = "12"
        model.useDifferentEmail()
        #expect(model.step == .email)
        #expect(model.code.isEmpty)
        #expect(model.problem == nil)
    }
}
