import Foundation
import GuapoCore
import Supabase
import Testing
@testable import Guapo

@Suite("Error messages")
struct UserFacingErrorTests {
    private func message(_ error: any Error) -> String {
        UserFacingError.from(error, while: "save this piece").message
    }

    @Test func backendErrorsReadAsSentences() {
        #expect(message(BackendError.offline) == "You're offline. Couldn't save this piece.")
        #expect(message(BackendError.notSignedIn) == "You've been signed out. Sign in again to save this piece.")
        #expect(message(BackendError.notFound) == "That piece no longer exists.")
        #expect(message(BackendError.invalidCode) == "That code didn't work. Check the latest email, or send a new one.")
        #expect(message(BackendError.server("pgrst: boom")) == "The server had a problem. Couldn't save this piece.")
        #expect(message(BackendError.signUpsClosed).hasPrefix("That email doesn't have a Guapo closet."))
    }

    @Test func rateLimitsSayHowLong() {
        #expect(message(BackendError.rateLimited(retryAfterSeconds: 42)) == "Too many tries. You can try again in 42 seconds.")
        #expect(message(BackendError.rateLimited(retryAfterSeconds: nil)) == "Too many tries. Give it a minute, then try again.")
        #expect(message(BackendError.rateLimited(retryAfterSeconds: 0)) == "Too many tries. Give it a minute, then try again.")
    }

    @Test func edgeFunctionsWriteTheirOwnMessage() {
        let error = BackendError.edgeFunction(status: 502, code: "model_unavailable", message: "The tagger is busy.")
        #expect(message(error) == "The tagger is busy.")
    }

    @Test func onlyRecoverableErrorsOfferARetry() {
        #expect(UserFacingError.from(BackendError.offline, while: "x").isRetryable)
        #expect(UserFacingError.from(BackendError.server("x"), while: "x").isRetryable)
        #expect(!UserFacingError.from(BackendError.notSignedIn, while: "x").isRetryable)
        #expect(!UserFacingError.from(BackendError.notFound, while: "x").isRetryable)
        #expect(!UserFacingError.from(BackendError.invalidCode, while: "x").isRetryable)
        #expect(!UserFacingError.from(BackendError.signUpsClosed, while: "x").isRetryable)
    }

    @Test func systemErrors() {
        #expect(message(URLError(.notConnectedToInternet)) == "You're offline. Couldn't save this piece.")
        #expect(message(URLError(.timedOut)) == "That took too long. Couldn't save this piece.")
        #expect(message(SubjectLiftError.unreadableImage) == "That photo couldn't be read. Try another one.")
    }

    @Test func developerMessagesNeverReachThePerson() {
        struct Opaque: Error {}
        let decoding = DecodingError.dataCorrupted(.init(codingPath: [], debugDescription: "Expected String at items[3].name"))
        #expect(message(Opaque()) == "Something went wrong. Couldn't save this piece.")
        #expect(message(decoding) == "Something went wrong. Couldn't save this piece.")
        #expect(message(FunctionsError.relayError) == "Something went wrong. Couldn't save this piece.")
    }

    @Test func aUserFacingErrorPassesThrough() {
        let original = UserFacingError("Already written for people.", isRetryable: false)
        #expect(UserFacingError.from(original, while: "x") == original)
    }
}

@Suite("Supabase error translation")
struct SupabaseErrorTranslationTests {
    private func authError(_ code: ErrorCode, message: String = "Auth failed", status: Int = 400) -> AuthError {
        .api(
            message: message,
            errorCode: code,
            underlyingData: Data(),
            underlyingResponse: HTTPURLResponse(
                url: URL(string: "https://example.supabase.co/auth/v1/verify")!,
                statusCode: status,
                httpVersion: nil,
                headerFields: nil
            )!
        )
    }

    private func translated(_ error: any Error) -> BackendError? {
        SupabaseService.translate(error) as? BackendError
    }

    @Test func wrongOrExpiredCodes() {
        #expect(translated(authError(.otpExpired, message: "Token has expired or is invalid", status: 403)) == .invalidCode)
        #expect(translated(authError(.invalidCredentials)) == .invalidCode)
        #expect(translated(authError(.flowStateExpired)) == .invalidCode)
    }

    @Test func rateLimitsCarryTheCooldown() {
        let cooldown = authError(
            .overEmailSendRateLimit,
            message: "For security purposes, you can only request this after 42 seconds.",
            status: 429
        )
        #expect(translated(cooldown) == .rateLimited(retryAfterSeconds: 42))
        #expect(translated(authError(.overRequestRateLimit, status: 429)) == .rateLimited(retryAfterSeconds: nil))
        // A 429 without a known code is still a rate limit.
        #expect(translated(authError(ErrorCode("something_new"), status: 429)) == .rateLimited(retryAfterSeconds: nil))
    }

    @Test func cooldownParsing() {
        #expect(SupabaseService.retryAfterSeconds(in: "you can only request this after 1 second.") == 1)
        #expect(SupabaseService.retryAfterSeconds(in: "you can only request this after 59 seconds.") == 59)
        #expect(SupabaseService.retryAfterSeconds(in: "Email rate limit exceeded") == nil)
    }

    @Test func closedSignUps() {
        #expect(translated(authError(.otpDisabled, message: "Signups not allowed for otp", status: 422)) == .signUpsClosed)
        #expect(translated(authError(.signupDisabled)) == .signUpsClosed)
    }

    @Test func lostSessions() {
        #expect(translated(AuthError.sessionMissing) == .notSignedIn)
        #expect(translated(authError(.refreshTokenNotFound)) == .notSignedIn)
    }

    @Test func unknownAuthErrorsAreServerErrors() {
        guard case let .server(detail)? = translated(authError(ErrorCode("something_new"), message: "Boom", status: 500)) else {
            Issue.record("Expected a server error")
            return
        }
        #expect(detail.contains("something_new"))
    }

    @Test func networkFailuresMeanOffline() {
        for code in [URLError.notConnectedToInternet, .networkConnectionLost, .cannotFindHost, .cannotConnectToHost] {
            #expect(translated(URLError(code)) == .offline)
        }
        // Other URL errors keep their identity for UserFacingError to read.
        #expect((SupabaseService.translate(URLError(.timedOut)) as? URLError)?.code == .timedOut)
    }

    @Test func aRequestCancelledWithItsTaskIsACancellation() {
        // So "Fill in myself" or a sign-out never shows up as "Something went wrong".
        #expect(SupabaseService.translate(URLError(.cancelled)) is CancellationError)
    }

    @Test func edgeFunctionErrorsKeepTheirMessage() throws {
        let body = try JSONSerialization.data(withJSONObject: [
            "error": ["code": "model_unavailable", "message": "The tagger is busy. Try again, or tag it yourself."],
            "request_id": "req_123",
        ])
        #expect(translated(FunctionsError.httpError(code: 502, data: body)) == .edgeFunction(
            status: 502,
            code: "model_unavailable",
            message: "The tagger is busy. Try again, or tag it yourself."
        ))
        #expect(translated(FunctionsError.httpError(code: 401, data: Data("Unauthorized".utf8))) == .notSignedIn)
        #expect(translated(FunctionsError.httpError(code: 500, data: Data())) == .server("edge function returned 500"))
        #expect(translated(FunctionsError.relayError) == .server("functions relay error"))
    }

    @Test func databaseErrors() {
        #expect(translated(PostgrestError(code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned")) == .notFound)
        #expect(translated(PostgrestError(code: "42501", message: "new row violates row-level security policy")) == .notSignedIn)
        #expect(translated(PostgrestError(code: "PGRST301", message: "JWT expired")) == .notSignedIn)
        // enforce_closet_size raises program_limit_exceeded at 500 pieces.
        #expect(translated(PostgrestError(code: "54000", message: "a closet holds at most 500 pieces")) == .closetFull)
        guard case .server? = translated(PostgrestError(code: "23514", message: "check constraint")) else {
            Issue.record("Expected a server error")
            return
        }
    }

    @Test func storageErrors() {
        #expect(translated(StorageError(statusCode: "404", message: "Object not found")) == .notFound)
        // The insert policy refuses uploads past the 250 MB folder limit.
        #expect(translated(StorageError(statusCode: "403", message: "new row violates row-level security policy")) == .storageFull)
        #expect(translated(StorageError(statusCode: "413", message: "Payload too large")) == .server("storage: Payload too large"))
    }

    @Test func ourOwnErrorsPassThrough() {
        #expect(SupabaseService.translate(CancellationError()) is CancellationError)
        #expect(translated(BackendError.notFound) == .notFound)
    }
}
